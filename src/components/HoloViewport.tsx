import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LayerMode, ParsedStructure, VoxelBlock } from '../utils/nbtParser';
import { formatBlockName, getBlockVisualSpec } from '../utils/blockCatalog';
import {
  createBlockTexturePair,
  createContactShadowTexture,
  ProceduralBlockTextures,
} from '../utils/proceduralTextures';

export type RenderStyle = 'solid' | 'hologram' | 'blueprint';
export type CameraPreset = 'hero' | 'front' | 'back' | 'side' | 'top';

export interface SelectedVoxelInfo {
  x: number;
  y: number;
  z: number;
  blockId: string;
  displayName: string;
}

interface HoloViewportProps {
  structure: ParsedStructure;
  layerMode: LayerMode;
  activeLayer: number;
  renderStyle: RenderStyle;
  opacity: number;
  selectedMaterialId: string | null;
  selectedVoxel: SelectedVoxelInfo | null;
  cameraPresetRequest: { preset: CameraPreset; seq: number } | null;
  onSelectVoxel: (voxel: SelectedVoxelInfo | null) => void;
}

// Reusable math helpers outside render loop (zero GC)
const _dummy = new THREE.Object3D();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _targetCamPos = new THREE.Vector3();
const _targetControlsPos = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface InstancedBucket {
  blockId: string;
  mesh: THREE.InstancedMesh;
  material: THREE.MeshStandardMaterial;
  textures: ProceduralBlockTextures;
  voxels: VoxelBlock[];
}

export const HoloViewport: React.FC<HoloViewportProps> = ({
  structure,
  layerMode,
  activeLayer,
  renderStyle,
  opacity,
  selectedMaterialId,
  selectedVoxel,
  cameraPresetRequest,
  onSelectVoxel,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectVoxelRef = useRef(onSelectVoxel);
  onSelectVoxelRef.current = onSelectVoxel;

  const engineRef = useRef<{
    rebuildStructure: (next: ParsedStructure) => void;
    updateVisibilityAndMaterials: (
      nextLayerMode: LayerMode,
      nextActiveLayer: number,
      nextRenderStyle: RenderStyle,
      nextOpacity: number,
      nextMaterialId: string | null
    ) => void;
    updateSelectionBox: (sel: SelectedVoxelInfo | null, size: [number, number, number]) => void;
    applyCameraPreset: (preset: CameraPreset, immediate?: boolean) => void;
  } | null>(null);

  const latestPropsRef = useRef({
    structure,
    layerMode,
    activeLayer,
    renderStyle,
    opacity,
    selectedMaterialId,
    selectedVoxel,
  });
  latestPropsRef.current = {
    structure,
    layerMode,
    activeLayer,
    renderStyle,
    opacity,
    selectedMaterialId,
    selectedVoxel,
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1116);
    scene.fog = new THREE.FogExp2(0x0b1116, 0.0018);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.25, 1400);
    camera.position.set(42, 40, 68);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // Studio Environment Reflections (active on every device for consistent PBR match)
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    // Three-point studio lighting with warm key + cool hemisphere fill + crisp teal rim
    const hemiLight = new THREE.HemisphereLight(0xcbe5ff, 0x101a24, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e3, 2.2);
    keyLight.position.set(44, 78, 52);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 220;
      keyLight.shadow.camera.left = -45;
      keyLight.shadow.camera.right = 45;
      keyLight.shadow.camera.top = 65;
      keyLight.shadow.camera.bottom = -25;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x5eead4, 1.05);
    rimLight.position.set(-48, 42, -46);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-34, 18, 40);
    scene.add(fillLight);

    // OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 12;
    controls.maxDistance = 190;
    controls.maxPolarAngle = Math.PI * 0.54;
    controls.target.set(0, 26, 0);

    // Grounded architectural stage group
    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    const floorGeo = new THREE.CircleGeometry(220, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b1116,
      roughness: 0.98,
      metalness: 0.0,
      envMapIntensity: 0.12,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.06;
    floorMesh.receiveShadow = !isSoftwareGl;
    stageGroup.add(floorMesh);

    const gridHelper = new THREE.GridHelper(120, 60, 0x22404f, 0x152532);
    gridHelper.position.y = -0.03;
    stageGroup.add(gridHelper);

    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(54, 34);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = -0.015;
    stageGroup.add(contactShadow);

    // Dynamic structure container
    const structureGroup = new THREE.Group();
    scene.add(structureGroup);

    // Bounding outline & slice plane group
    const guidesGroup = new THREE.Group();
    scene.add(guidesGroup);

    let boundingWire: THREE.LineSegments | null = null;
    let slicePlaneMesh: THREE.Mesh | null = null;
    let slicePlaneOutline: THREE.LineSegments | null = null;

    // Selected voxel wireframe highlight
    const selectBoxGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.06, 1.06, 1.06));
    const selectBoxMat = new THREE.LineBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.95,
    });
    const selectBoxWire = new THREE.LineSegments(selectBoxGeo, selectBoxMat);
    selectBoxWire.visible = false;
    scene.add(selectBoxWire);

    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    let buckets: InstancedBucket[] = [];
    let currentSize: [number, number, number] = [36, 54, 12];

    // On-demand render & camera transition state
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let isDisposed = false;
    let isTransitioning = false;
    let lastTimestamp = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext | null;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (isDisposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (isDisposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (isDisposed) return;
        renderDirty = false;
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTimestamp) / 1000));
        lastTimestamp = now;

        if (isTransitioning) {
          if (isSoftwareGl) {
            camera.position.copy(_targetCamPos);
            controls.target.copy(_targetControlsPos);
            isTransitioning = false;
          } else {
            const alpha = 1 - Math.exp(-8 * dt);
            camera.position.lerp(_targetCamPos, alpha);
            controls.target.lerp(_targetControlsPos, alpha);
            if (
              camera.position.distanceTo(_targetCamPos) < 0.08 &&
              controls.target.distanceTo(_targetControlsPos) < 0.08
            ) {
              camera.position.copy(_targetCamPos);
              controls.target.copy(_targetControlsPos);
              isTransitioning = false;
            } else {
              renderDirty = true;
            }
          }
        }

        const didDamp = controls.update();
        if (didDamp && !isSoftwareGl) {
          renderDirty = true;
        }

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty && !isDisposed) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    }

    const handleControlsStart = () => {
      isTransitioning = false;
    };
    const handleControlsChange = () => {
      requestRender();
    };
    controls.addEventListener('start', handleControlsStart);
    controls.addEventListener('change', handleControlsChange);

    function disposeBuckets() {
      for (const b of buckets) {
        structureGroup.remove(b.mesh);
        b.mesh.dispose();
        b.material.dispose();
        b.textures.map.dispose();
        b.textures.bumpMap.dispose();
      }
      buckets = [];
    }

    function disposeGuides() {
      if (boundingWire) {
        guidesGroup.remove(boundingWire);
        boundingWire.geometry.dispose();
        (boundingWire.material as THREE.Material).dispose();
        boundingWire = null;
      }
      if (slicePlaneMesh) {
        guidesGroup.remove(slicePlaneMesh);
        slicePlaneMesh.geometry.dispose();
        (slicePlaneMesh.material as THREE.Material).dispose();
        slicePlaneMesh = null;
      }
      if (slicePlaneOutline) {
        guidesGroup.remove(slicePlaneOutline);
        slicePlaneOutline.geometry.dispose();
        (slicePlaneOutline.material as THREE.Material).dispose();
        slicePlaneOutline = null;
      }
    }

    function computeCameraForPreset(preset: CameraPreset, size: [number, number, number]) {
      const [sx, sy, sz] = size;
      const radius = Math.max(sx * 1.15, sy * 1.48, sz * 1.15);
      const centerY = sy * 0.49;
      _targetControlsPos.set(0, centerY, 0);

      switch (preset) {
        case 'front':
          _targetCamPos.set(0, centerY + sy * 0.03, radius * 1.24);
          break;
        case 'back':
          _targetCamPos.set(0, centerY + sy * 0.03, -radius * 1.24);
          break;
        case 'side':
          _targetCamPos.set(radius * 1.28, centerY + sy * 0.05, 0);
          break;
        case 'top':
          _targetCamPos.set(0.01, sy + radius * 1.05, radius * 0.14);
          break;
        case 'hero':
        default:
          _targetCamPos.set(radius * 0.56, centerY + sy * 0.18, radius * 1.08);
          break;
      }
    }

    function applyCameraPreset(preset: CameraPreset, immediate = false) {
      computeCameraForPreset(preset, currentSize);
      if (immediate || isSoftwareGl) {
        camera.position.copy(_targetCamPos);
        controls.target.copy(_targetControlsPos);
        isTransitioning = false;
      } else {
        isTransitioning = true;
      }
      lastTimestamp = performance.now();
      requestRender();
    }

    function rebuildGuides(size: [number, number, number]) {
      disposeGuides();
      const [sx, sy, sz] = size;

      // Subtle Holoprint bounding box outline
      const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(sx + 0.12, sy + 0.12, sz + 0.12));
      const boxMat = new THREE.LineBasicMaterial({
        color: 0x1e3a48,
        transparent: true,
        opacity: 0.55,
      });
      boundingWire = new THREE.LineSegments(boxEdges, boxMat);
      boundingWire.position.set(0, sy / 2, 0);
      guidesGroup.add(boundingWire);

      // Contact shadow & stage scale matches footprint
      contactShadow.scale.set((sx + 18) / 54, (sz + 20) / 34, 1);
      const maxDim = Math.max(sx, sy, sz);
      controls.maxDistance = Math.max(210, maxDim * 3.4);
      const gridScale = Math.max(1, Math.ceil((Math.max(sx, sz) + 40) / 120));
      gridHelper.scale.set(gridScale, 1, gridScale);
      floorMesh.scale.set(gridScale, gridScale, 1);

      // Layer slice plane (shown in cumulative / single mode)
      const planeGeo = new THREE.PlaneGeometry(sx + 4, sz + 4);
      const planeMat = new THREE.MeshBasicMaterial({
        color: 0x14b8a6,
        transparent: true,
        opacity: 0.09,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      slicePlaneMesh = new THREE.Mesh(planeGeo, planeMat);
      slicePlaneMesh.rotation.x = -Math.PI / 2;
      slicePlaneMesh.visible = false;
      guidesGroup.add(slicePlaneMesh);

      const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(sx + 4, 0.02, sz + 4));
      const outlineMat = new THREE.LineBasicMaterial({
        color: 0x2dd4bf,
        transparent: true,
        opacity: 0.55,
      });
      slicePlaneOutline = new THREE.LineSegments(outlineGeo, outlineMat);
      slicePlaneOutline.visible = false;
      guidesGroup.add(slicePlaneOutline);
    }

    function rebuildStructure(next: ParsedStructure) {
      disposeBuckets();
      currentSize = next.size;
      rebuildGuides(next.size);

      // Group voxels by blockId
      const grouped = new Map<string, VoxelBlock[]>();
      for (const v of next.voxels) {
        let list = grouped.get(v.blockId);
        if (!list) {
          list = [];
          grouped.set(v.blockId, list);
        }
        list.push(v);
      }

      for (const [blockId, voxels] of grouped.entries()) {
        const spec = getBlockVisualSpec(blockId);
        const textures = createBlockTexturePair(spec, maxAnisotropy);
        const material = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: textures.map,
          bumpMap: textures.bumpMap,
          bumpScale: 0.045,
          roughness: spec.roughness,
          metalness: spec.metalness,
          emissive: spec.emissive ? new THREE.Color(spec.emissive) : new THREE.Color(0x000000),
          emissiveIntensity: spec.emissiveIntensity ?? 0,
        });

        const mesh = new THREE.InstancedMesh(unitBoxGeo, material, voxels.length);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = !isSoftwareGl;
        mesh.frustumCulled = false;
        mesh.userData.blockId = blockId;

        structureGroup.add(mesh);
        buckets.push({ blockId, mesh, material, textures, voxels });
      }

      const lp = latestPropsRef.current;
      updateVisibilityAndMaterials(
        lp.layerMode,
        lp.activeLayer,
        lp.renderStyle,
        lp.opacity,
        lp.selectedMaterialId
      );
      applyCameraPreset('hero', true);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }
      requestRender();
    }

    function updateVisibilityAndMaterials(
      nextLayerMode: LayerMode,
      nextActiveLayer: number,
      nextRenderStyle: RenderStyle,
      nextOpacity: number,
      nextMaterialId: string | null
    ) {
      const [sx, , sz] = currentSize;
      const offsetX = sx / 2 - 0.5;
      const offsetZ = sz / 2 - 0.5;

      for (const bucket of buckets) {
        const spec = getBlockVisualSpec(bucket.blockId);
        const isHighlighted = !nextMaterialId || bucket.blockId === nextMaterialId;
        const isDimmed = Boolean(nextMaterialId) && !isHighlighted;

        // Material finish based on renderStyle + highlight
        if (nextRenderStyle === 'hologram') {
          bucket.material.wireframe = false;
          bucket.material.transparent = true;
          bucket.material.opacity = isDimmed ? Math.max(0.08, nextOpacity * 0.16) : nextOpacity;
          bucket.material.depthWrite = !isDimmed && nextOpacity >= 0.92;
          bucket.material.emissive.set(isDimmed ? 0x062028 : 0x0f766e);
          bucket.material.emissiveIntensity = isDimmed ? 0.15 : 0.42;
        } else if (nextRenderStyle === 'blueprint') {
          bucket.material.wireframe = true;
          bucket.material.transparent = true;
          bucket.material.opacity = isDimmed ? 0.14 : Math.max(0.55, nextOpacity);
          bucket.material.depthWrite = false;
          bucket.material.emissive.set(isHighlighted ? 0x14b8a6 : 0x0f2936);
          bucket.material.emissiveIntensity = isHighlighted ? 0.65 : 0.2;
        } else {
          // Solid PBR mode
          bucket.material.wireframe = false;
          const solidAlpha = isDimmed ? 0.14 : nextOpacity;
          bucket.material.transparent = solidAlpha < 0.99;
          bucket.material.opacity = solidAlpha;
          bucket.material.depthWrite = !isDimmed && solidAlpha >= 0.99;
          bucket.material.emissive.set(spec.emissive ?? '#000000');
          bucket.material.emissiveIntensity = isDimmed ? 0 : spec.emissiveIntensity ?? 0;
        }
        bucket.material.needsUpdate = true;

        // Pack visible voxel matrices for this bucket
        let count = 0;
        const visibleVoxels: VoxelBlock[] = [];
        for (let i = 0; i < bucket.voxels.length; i++) {
          const v = bucket.voxels[i];
          if (nextLayerMode === 'single' && v.y !== nextActiveLayer) continue;
          if (nextLayerMode === 'cumulative' && v.y > nextActiveLayer) continue;

          _dummy.position.set(v.x - offsetX, v.y + 0.5, v.z - offsetZ);
          _dummy.scale.set(1, 1, 1);
          _dummy.updateMatrix();
          bucket.mesh.setMatrixAt(count, _dummy.matrix);
          visibleVoxels.push(v);
          count++;
        }

        bucket.mesh.count = count;
        bucket.mesh.userData.visibleVoxels = visibleVoxels;
        bucket.mesh.instanceMatrix.needsUpdate = true;
        if (count > 0) {
          bucket.mesh.computeBoundingSphere();
        }
      }

      // Slice guide plane visibility
      const showSlice = nextLayerMode !== 'full';
      if (slicePlaneMesh && slicePlaneOutline) {
        slicePlaneMesh.visible = showSlice;
        slicePlaneOutline.visible = showSlice;
        const planeY = nextActiveLayer + 0.02;
        slicePlaneMesh.position.y = planeY;
        slicePlaneOutline.position.y = planeY;
      }

      requestRender();
    }

    function updateSelectionBox(sel: SelectedVoxelInfo | null, size: [number, number, number]) {
      if (!sel) {
        selectBoxWire.visible = false;
        requestRender();
        return;
      }
      const [sx, , sz] = size;
      const offsetX = sx / 2 - 0.5;
      const offsetZ = sz / 2 - 0.5;
      selectBoxWire.position.set(sel.x - offsetX, sel.y + 0.5, sel.z - offsetZ);
      selectBoxWire.visible = true;
      requestRender();
    }

    engineRef.current = {
      rebuildStructure,
      updateVisibilityAndMaterials,
      updateSelectionBox,
      applyCameraPreset,
    };

    // Initial mount build
    rebuildStructure(latestPropsRef.current.structure);

    // Click-to-pick voxel raycasting (distinguished from orbit drag)
    let downX = 0;
    let downY = 0;
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      if (dx * dx + dy * dy > 25) return; // User was orbiting

      const rect = renderer.domElement.getBoundingClientRect();
      _ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      _raycaster.setFromCamera(_ndc, camera);
      const activeMeshes = buckets.filter((b) => b.mesh.count > 0).map((b) => b.mesh);
      const hits = _raycaster.intersectObjects(activeMeshes, false);

      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const hitMesh = hits[0].object as THREE.InstancedMesh;
        const visibleList = hitMesh.userData.visibleVoxels as VoxelBlock[] | undefined;
        const voxel = visibleList?.[hits[0].instanceId];
        if (voxel) {
          onSelectVoxelRef.current({
            x: voxel.x,
            y: voxel.y,
            z: voxel.z,
            blockId: voxel.blockId,
            displayName: formatBlockName(voxel.blockId),
          });
          return;
        }
      }
      onSelectVoxelRef.current(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver for crisp layout updates
    const resizeObserver = new ResizeObserver(() => {
      if (isDisposed) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    // WebGL context loss safety
    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    const onContextRestored = () => {
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    return () => {
      isDisposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', handleControlsStart);
      controls.removeEventListener('change', handleControlsChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      disposeBuckets();
      disposeGuides();
      unitBoxGeo.dispose();
      selectBoxGeo.dispose();
      selectBoxMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
  }, []);

  // Sync structure changes without remounting WebGL
  useEffect(() => {
    engineRef.current?.rebuildStructure(structure);
  }, [structure]);

  // Sync layer/material/renderStyle/opacity changes
  useEffect(() => {
    engineRef.current?.updateVisibilityAndMaterials(
      layerMode,
      activeLayer,
      renderStyle,
      opacity,
      selectedMaterialId
    );
  }, [layerMode, activeLayer, renderStyle, opacity, selectedMaterialId]);

  // Sync selection wireframe
  useEffect(() => {
    engineRef.current?.updateSelectionBox(selectedVoxel, structure.size);
  }, [selectedVoxel, structure.size]);

  // Handle camera preset requests
  useEffect(() => {
    if (cameraPresetRequest) {
      engineRef.current?.applyCameraPreset(cameraPresetRequest.preset);
    }
  }, [cameraPresetRequest]);

  return (
    <div
      ref={mountRef}
      data-testid="holo-viewport"
      className="w-full h-full relative cursor-grab active:cursor-grabbing"
      aria-label="Interactive 3D HoloPrint structure viewport"
    />
  );
};
