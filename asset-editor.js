import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  ASSET_ACTIONS,
  ASSET_EVENTS,
  ENTITY_TYPES,
  calculateArcadeArmor,
  createDefaultAssetDefinition,
  normalizeAssetDefinition,
} from './asset-schema.js';

const MAX_MODEL_BYTES = 100 * 1024 * 1024;
const ENTITY_LABELS = {
  shell: 'Shell',
  missile: 'Missile',
  drone: 'Drone',
  torpedo: 'Torpedo',
  debris: 'Debris',
  lifeboat: 'Lifeboat',
  helicopter: 'Helicopter',
  aircraft: 'Aircraft',
};
const TRIGGER_LABELS = {
  spawn_in: 'Spawn in',
  hit: 'Hit',
  part_destroyed: 'Part destroyed',
  shoot: 'Shoot',
  shot: 'Shot',
  repair: 'Repair',
  spawn_entity: 'Spawn entity',
  die: 'Die',
  armor_punctured: 'Armor punctured',
};

const $ = (id) => document.getElementById(id);
let definition = createDefaultAssetDefinition();
let modelRoot = null;
let modelBytes = null;
let modelFileName = '';
let animationClips = [];
let animationMixer = null;
let currentAnimation = null;
let selectedNodePath = '';
let selectedHardpointIndex = -1;
let selectedMunitionIndex = -1;
let selectedTriggerIndex = -1;

const canvas = $('preview-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x091626);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 3000);
camera.position.set(7, 5, 9);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0, 0);
scene.add(new THREE.HemisphereLight(0xc9e7ff, 0x18202d, 2));
const keyLight = new THREE.DirectionalLight(0xffe6c2, 3.2);
keyLight.position.set(8, 12, 6);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x6daaff, 1.4);
fillLight.position.set(-8, 4, -7);
scene.add(fillLight);
scene.add(new THREE.GridHelper(12, 24, 0x3c617b, 0x20354a));
const previewPivot = new THREE.Group();
scene.add(previewPivot);
const gltfLoader = new GLTFLoader();
const clock = new THREE.Clock();

function setStatus(message, isError = false) {
  $('status').textContent = message;
  $('status').style.color = isError ? '#fca5a5' : '#7dd3fc';
}

function resizePreview() {
  const width = Math.max(1, canvas.clientWidth);
  const height = Math.max(1, canvas.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function animate() {
  requestAnimationFrame(animate);
  if (document.hidden) return;
  const delta = Math.min(clock.getDelta(), 0.05);
  if (animationMixer) animationMixer.update(delta);
  controls.update();
  renderer.render(scene, camera);
}

function populateSelect(select, values, labelForValue = (value) => value, blankLabel = null) {
  select.replaceChildren();
  if (blankLabel !== null) {
    const blankOption = document.createElement('option');
    blankOption.value = '';
    blankOption.textContent = blankLabel;
    select.append(blankOption);
  }
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = labelForValue(value);
    select.append(option);
  }
}

function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
    reader.onload = () => resolve(reader.result);
    reader.readAsArrayBuffer(file);
  });
}

function validateGlb(buffer, fileName) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 12) {
    throw new Error('The model file is empty or incomplete.');
  }
  if (buffer.byteLength > MAX_MODEL_BYTES) {
    throw new Error('GLB files must be 100 MB or smaller.');
  }
  const bytes = new Uint8Array(buffer, 0, 12);
  if (bytes[0] !== 0x67 || bytes[1] !== 0x6c || bytes[2] !== 0x54 || bytes[3] !== 0x46) {
    throw new Error(`${fileName} is not a binary glTF (.glb) file.`);
  }
  const version = new DataView(buffer).getUint32(4, true);
  if (version !== 2) throw new Error('Only glTF 2.0 binary (.glb) models are supported.');
}

function parseGlb(buffer) {
  return new Promise((resolve, reject) => {
    gltfLoader.parse(buffer, window.location.href, resolve, reject);
  });
}

function clearModel() {
  if (animationMixer) {
    animationMixer.stopAllAction();
    animationMixer = null;
  }
  currentAnimation = null;
  if (modelRoot) previewPivot.remove(modelRoot);
  modelRoot = null;
  animationClips = [];
  $('model-tree').replaceChildren();
  populateAnimationSelects();
}

async function loadModelBuffer(buffer, fileName) {
  validateGlb(buffer, fileName);
  setStatus(`Loading ${fileName}...`);
  const gltf = await parseGlb(buffer);
  clearModel();
  modelRoot = gltf.scene;
  animationClips = gltf.animations || [];
  modelBytes = buffer.slice(0);
  modelFileName = fileName;
  previewPivot.add(modelRoot);
  const bounds = new THREE.Box3().setFromObject(modelRoot);
  if (!bounds.isEmpty()) {
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    const largestSide = Math.max(size.x, size.y, size.z, 0.001);
    modelRoot.position.sub(center);
    modelRoot.scale.multiplyScalar(5 / largestSide);
    camera.position.set(7, 5, 9);
    controls.target.set(0, 0, 0);
    controls.update();
  }
  animationMixer = new THREE.AnimationMixer(modelRoot);
  populateAnimationSelects();
  renderModelTree();
  selectedNodePath = 'root';
  renderSelectedPart();
  setStatus(`Loaded ${fileName}. Preview transforms are not written back to the model.`);
}

function nodeLabel(node, fallback) {
  if (node.name) return node.name;
  if (node.isMesh) return `Mesh ${fallback}`;
  return `Group ${fallback}`;
}

function renderModelTree() {
  const tree = $('model-tree');
  tree.replaceChildren();
  if (!modelRoot) {
    tree.textContent = 'Load a GLB to inspect its hierarchy.';
    return;
  }
  const addNode = (node, path, depth, indexLabel) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `tree-row${path === selectedNodePath ? ' selected' : ''}`;
    button.style.paddingLeft = `${8 + depth * 14}px`;
    button.textContent = `${node.isMesh ? '◇' : '▸'} ${nodeLabel(node, indexLabel)}`;
    button.title = `Node path: ${path}`;
    button.addEventListener('click', () => {
      selectedNodePath = path;
      renderModelTree();
      renderSelectedPart();
    });
    tree.append(button);
    node.children.forEach((child, index) => addNode(child, `${path}/${index}`, depth + 1, index));
  };
  addNode(modelRoot, 'root', 0, 'root');
}

function renderSelectedPart() {
  const part = definition.parts.find((entry) => entry.nodePath === selectedNodePath);
  $('part-heading').textContent = selectedNodePath ? `Selected part — ${selectedNodePath}` : 'Selected part';
  $('part-name').value = part ? part.name : '';
  $('part-hp').value = part ? part.hitPoints : 100;
  $('part-armor').value = part ? part.armorRating : 0;
  $('part-radius').value = part ? part.collisionRadius : 1;
  $('part-breakable').checked = part ? part.breakable : true;
  $('part-reveal').checked = part ? part.revealWhenDestroyed : false;
  $('remove-part').disabled = !part;
}

function populateAnimationSelects() {
  const names = animationClips.map((clip) => clip.name).filter(Boolean);
  const ids = ['anim-idle', 'anim-move', 'anim-shoot', 'anim-damaged'];
  for (const id of ids) {
    const select = $(id);
    const currentValue = definition.animations[id.slice(5)];
    populateSelect(select, names, (name) => name, 'Not assigned');
    select.value = names.includes(currentValue) ? currentValue : '';
    select.onchange = () => {
      definition.animations[id.slice(5)] = select.value;
      updatePreviewAnimationSelect();
    };
  }
  updatePreviewAnimationSelect();
}

function updatePreviewAnimationSelect() {
  const select = $('preview-animation');
  const previous = select.value;
  populateSelect(select, animationClips.map((clip) => clip.name).filter(Boolean), (name) => name, 'No animations');
  select.value = animationClips.some((clip) => clip.name === previous) ? previous : (select.options[1]?.value || '');
  $('play-animation').disabled = !select.value;
  $('stop-animation').disabled = !animationMixer;
}

function playAnimation(name) {
  if (!animationMixer || !name) return;
  const clip = animationClips.find((candidate) => candidate.name === name);
  if (!clip) return;
  if (currentAnimation) currentAnimation.fadeOut(0.15);
  currentAnimation = animationMixer.clipAction(clip);
  currentAnimation.reset().fadeIn(0.15).play();
}

function syncDefinitionFromForm() {
  definition.name = $('asset-name').value.trim() || 'Custom Vessel';
  definition.stats.hitPoints = Number($('asset-hp').value);
  definition.stats.armorRating = Number($('asset-armor').value);
  definition.physics.mode = $('physics-mode').value;
  definition.physics.mass = Number($('physics-mass').value);
  definition.physics.drag = Number($('physics-drag').value);
  definition.physics.lift = Number($('physics-lift').value);
  definition.physics.buoyancy = Number($('physics-buoyancy').value);
  definition.physics.runningGear = $('running-gear').value;
  definition.physics.wheelCount = Number($('wheel-count').value);
  definition.physics.treadCount = Number($('tread-count').value);
  definition.physics.suspension.spring = Number($('suspension-spring').value);
  definition.physics.suspension.damping = Number($('suspension-damping').value);
  definition.physics.suspension.travel = Number($('suspension-travel').value);
}

function renderDefinitionForm() {
  $('asset-name').value = definition.name;
  $('asset-hp').value = definition.stats.hitPoints;
  $('asset-armor').value = definition.stats.armorRating;
  $('physics-mode').value = definition.physics.mode;
  $('physics-mass').value = definition.physics.mass;
  $('physics-drag').value = definition.physics.drag;
  $('physics-lift').value = definition.physics.lift;
  $('physics-buoyancy').value = definition.physics.buoyancy;
  $('running-gear').value = definition.physics.runningGear;
  $('wheel-count').value = definition.physics.wheelCount;
  $('tread-count').value = definition.physics.treadCount;
  $('suspension-spring').value = definition.physics.suspension.spring;
  $('suspension-damping').value = definition.physics.suspension.damping;
  $('suspension-travel').value = definition.physics.suspension.travel;
  renderHardpoints();
  renderMunitions();
  renderTriggers();
  populateAnimationSelects();
  renderSelectedPart();
  updateArmorCalculator();
}

function syncHardpointForm() {
  const hardpoint = definition.hardpoints[selectedHardpointIndex];
  if (!hardpoint) return;
  hardpoint.name = $('hp-name').value;
  hardpoint.entity = $('hp-entity').value;
  hardpoint.nodePath = $('hp-node').value;
  hardpoint.position = { x: Number($('hp-x').value), y: Number($('hp-y').value), z: Number($('hp-z').value) };
  hardpoint.direction = { x: Number($('hp-dx').value), y: Number($('hp-dy').value), z: Number($('hp-dz').value) };
  hardpoint.velocity = Number($('hp-velocity').value);
  hardpoint.impactRating = Number($('hp-impact').value);
  hardpoint.cooldown = Number($('hp-cooldown').value);
  hardpoint.spread = Number($('hp-spread').value);
}

function renderHardpoints() {
  const list = $('hardpoint-list');
  list.replaceChildren();
  definition.hardpoints.forEach((hardpoint, index) => {
    const row = document.createElement('div');
    row.className = 'list-item';
    const select = document.createElement('button');
    select.type = 'button';
    select.className = index === selectedHardpointIndex ? 'active' : '';
    select.textContent = `${hardpoint.name || `Hardpoint ${index + 1}`} · ${ENTITY_LABELS[hardpoint.entity] || hardpoint.entity}`;
    select.addEventListener('click', () => selectHardpoint(index));
    row.append(select);
    list.append(row);
  });
  const hardpoint = definition.hardpoints[selectedHardpointIndex];
  $('add-hardpoint').disabled = definition.hardpoints.length >= 32;
  $('delete-hardpoint').disabled = !hardpoint;
  const fields = {
    'hp-name': hardpoint?.name ?? '',
    'hp-entity': hardpoint?.entity ?? 'shell',
    'hp-node': hardpoint?.nodePath ?? '',
    'hp-x': hardpoint?.position.x ?? 0,
    'hp-y': hardpoint?.position.y ?? 0,
    'hp-z': hardpoint?.position.z ?? 0,
    'hp-dx': hardpoint?.direction.x ?? 1,
    'hp-dy': hardpoint?.direction.y ?? 0,
    'hp-dz': hardpoint?.direction.z ?? 0,
    'hp-velocity': hardpoint?.velocity ?? 42,
    'hp-impact': hardpoint?.impactRating ?? 26,
    'hp-cooldown': hardpoint?.cooldown ?? 1,
    'hp-spread': hardpoint?.spread ?? 0.04,
  };
  for (const [id, value] of Object.entries(fields)) $(id).value = value;
}

function selectHardpoint(index) {
  syncHardpointForm();
  selectedHardpointIndex = index;
  renderHardpoints();
}

function addHardpoint() {
  syncHardpointForm();
  definition.hardpoints.push({
    id: `hardpoint-${Date.now()}`,
    name: `Hardpoint ${definition.hardpoints.length + 1}`,
    nodePath: selectedNodePath,
    position: { x: 0, y: 1, z: 0 },
    direction: { x: 1, y: 0, z: 0 },
    entity: 'shell',
    velocity: 42,
    impactRating: 26,
    cooldown: 1,
    spread: 0.04,
  });
  selectedHardpointIndex = definition.hardpoints.length - 1;
  renderHardpoints();
}

function deleteHardpoint() {
  if (selectedHardpointIndex < 0) return;
  definition.hardpoints.splice(selectedHardpointIndex, 1);
  selectedHardpointIndex = definition.hardpoints.length ? Math.min(selectedHardpointIndex, definition.hardpoints.length - 1) : -1;
  renderHardpoints();
}

function syncMunitionForm() {
  const munition = definition.munitions[selectedMunitionIndex];
  if (!munition) return;
  munition.name = $('munition-name').value;
  munition.entity = $('munition-entity').value;
  munition.velocity = Number($('munition-velocity').value);
  munition.impactRating = Number($('munition-impact').value);
  munition.blastRadius = Number($('munition-radius').value);
  munition.lifetime = Number($('munition-life').value);
  munition.homing = Number($('munition-homing').value);
}

function renderMunitions() {
  const list = $('munition-list');
  list.replaceChildren();
  definition.munitions.forEach((munition, index) => {
    const row = document.createElement('div');
    row.className = 'list-item';
    const select = document.createElement('button');
    select.type = 'button';
    select.className = index === selectedMunitionIndex ? 'active' : '';
    select.textContent = `${munition.name || `Profile ${index + 1}`} · ${ENTITY_LABELS[munition.entity] || munition.entity}`;
    select.addEventListener('click', () => selectMunition(index));
    row.append(select);
    list.append(row);
  });
  const munition = definition.munitions[selectedMunitionIndex];
  $('add-munition').disabled = definition.munitions.length >= 32;
  $('delete-munition').disabled = !munition;
  $('munition-name').value = munition?.name ?? '';
  $('munition-entity').value = munition?.entity ?? 'shell';
  $('munition-velocity').value = munition?.velocity ?? 42;
  $('munition-impact').value = munition?.impactRating ?? 26;
  $('munition-radius').value = munition?.blastRadius ?? 0;
  $('munition-life').value = munition?.lifetime ?? 4;
  $('munition-homing').value = munition?.homing ?? 0;
}

function selectMunition(index) {
  syncMunitionForm();
  selectedMunitionIndex = index;
  renderMunitions();
}

function addMunition() {
  syncMunitionForm();
  definition.munitions.push({
    id: `munition-${Date.now()}`,
    name: `Munition ${definition.munitions.length + 1}`,
    entity: 'shell',
    velocity: 42,
    impactRating: 26,
    blastRadius: 0,
    lifetime: 4,
    homing: 0,
  });
  selectedMunitionIndex = definition.munitions.length - 1;
  renderMunitions();
}

function deleteMunition() {
  if (selectedMunitionIndex < 0) return;
  definition.munitions.splice(selectedMunitionIndex, 1);
  selectedMunitionIndex = definition.munitions.length ? Math.min(selectedMunitionIndex, definition.munitions.length - 1) : -1;
  renderMunitions();
}

function readTriggerForm() {
  return {
    id: selectedTriggerIndex >= 0 ? definition.triggers[selectedTriggerIndex].id : `trigger-${Date.now()}`,
    event: $('trigger-event').value,
    partId: $('trigger-part').value,
    action: $('trigger-action').value,
    amount: Number($('trigger-amount').value),
    message: $('trigger-message').value,
    animation: $('trigger-animation').value,
    entity: $('trigger-entity').value,
    velocity: Number($('trigger-velocity').value),
  };
}

function fillTriggerForm(trigger) {
  $('trigger-event').value = trigger?.event || 'hit';
  $('trigger-action').value = trigger?.action || 'message';
  $('trigger-part').value = trigger?.partId || '';
  $('trigger-amount').value = trigger?.amount ?? 10;
  $('trigger-message').value = trigger?.message || '';
  $('trigger-animation').value = trigger?.animation || '';
  $('trigger-entity').value = trigger?.entity || 'shell';
  $('trigger-velocity').value = trigger?.velocity ?? 42;
}

function renderTriggers() {
  const list = $('trigger-list');
  list.replaceChildren();
  definition.triggers.forEach((trigger, index) => {
    const row = document.createElement('div');
    row.className = 'list-item';
    const select = document.createElement('button');
    select.type = 'button';
    select.className = index === selectedTriggerIndex ? 'active' : '';
    select.textContent = `${TRIGGER_LABELS[trigger.event] || trigger.event} → ${trigger.action}`;
    select.addEventListener('click', () => {
      selectedTriggerIndex = index;
      fillTriggerForm(trigger);
      renderTriggers();
    });
    row.append(select);
    list.append(row);
  });
  $('add-trigger').disabled = definition.triggers.length >= 128 && selectedTriggerIndex < 0;
  $('delete-trigger').disabled = selectedTriggerIndex < 0;
  $('rule-json').value = JSON.stringify(definition.triggers, null, 2);
}

function addOrUpdateTrigger() {
  const trigger = readTriggerForm();
  if (selectedTriggerIndex >= 0) definition.triggers[selectedTriggerIndex] = trigger;
  else {
    definition.triggers.push(trigger);
    selectedTriggerIndex = definition.triggers.length - 1;
  }
  definition.triggers = normalizeAssetDefinition({ ...definition, triggers: definition.triggers }).triggers;
  fillTriggerForm(definition.triggers[selectedTriggerIndex]);
  renderTriggers();
}

function deleteTrigger() {
  if (selectedTriggerIndex < 0) return;
  definition.triggers.splice(selectedTriggerIndex, 1);
  selectedTriggerIndex = definition.triggers.length ? Math.min(selectedTriggerIndex, definition.triggers.length - 1) : -1;
  fillTriggerForm(definition.triggers[selectedTriggerIndex]);
  renderTriggers();
}

function updateArmorCalculator() {
  const result = calculateArcadeArmor(
    $('calc-armor').value,
    $('calc-impact').value,
    $('calc-angle').value,
  );
  const outcome = result.penetrates ? 'penetrates' : 'does not penetrate';
  $('armor-result').textContent = `Arcade result: ${outcome} · effective armor ${result.effectiveArmor.toFixed(1)} · remaining impact ${result.remainingImpact.toFixed(1)}. Fictional gameplay ratings only — not real-world measurements.`;
}

function commitHardpointAndMunitionInputs() {
  syncHardpointForm();
  syncMunitionForm();
}

function commitAllInputs() {
  syncDefinitionFromForm();
  commitHardpointAndMunitionInputs();
}

function applyNormalizedDefinition(value) {
  definition = normalizeAssetDefinition(value);
  selectedHardpointIndex = definition.hardpoints.length ? 0 : -1;
  selectedMunitionIndex = definition.munitions.length ? 0 : -1;
  selectedTriggerIndex = -1;
  renderDefinitionForm();
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

function base64ToArrayBuffer(base64) {
  if (typeof base64 !== 'string' || base64.length > Math.ceil(MAX_MODEL_BYTES * 4 / 3) + 8) {
    throw new Error('Package model data is missing or larger than 100 MB.');
  }
  const binary = atob(base64);
  if (binary.length > MAX_MODEL_BYTES) throw new Error('Package model must be 100 MB or smaller.');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function downloadPackage() {
  commitAllInputs();
  const normalized = normalizeAssetDefinition(definition);
  const assetPackage = {
    format: 'shipwreck-asset-package',
    version: 1,
    assetDefinition: normalized,
    model: modelBytes
      ? { fileName: modelFileName, encoding: 'base64', data: arrayBufferToBase64(modelBytes) }
      : null,
  };
  const blob = new Blob([JSON.stringify(assetPackage, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${normalized.name.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '') || 'custom-asset'}.shipwreck.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus('Asset package exported.');
}

async function openPackage(file) {
  if (file.size > 140 * 1024 * 1024) throw new Error('Asset packages must be 140 MB or smaller.');
  const parsed = JSON.parse(await file.text());
  if (!parsed || parsed.format !== 'shipwreck-asset-package' || parsed.version !== 1) {
    throw new Error('This is not a supported ShipWreck asset package.');
  }
  const normalized = normalizeAssetDefinition(parsed.assetDefinition);
  let buffer = null;
  let fileName = '';
  if (parsed.model !== null && parsed.model !== undefined) {
    if (parsed.model.encoding !== 'base64') throw new Error('Unsupported model encoding in asset package.');
    buffer = base64ToArrayBuffer(parsed.model.data);
    fileName = typeof parsed.model.fileName === 'string' ? parsed.model.fileName : 'asset.glb';
    validateGlb(buffer, fileName);
  }
  applyNormalizedDefinition(normalized);
  if (buffer) await loadModelBuffer(buffer, fileName);
  else {
    clearModel();
    modelBytes = null;
    modelFileName = '';
    renderModelTree();
    setStatus('Package loaded without a model file.');
  }
}

function applyToGame() {
  if (!modelBytes) {
    setStatus('Load a GLB before applying an asset to the game.', true);
    return;
  }
  if (!window.opener || window.opener.closed) {
    try {
      downloadPackage();
      setStatus('This browser isolates file tabs, so the package was exported. Import it in the game with Import Asset Package.');
    } catch (error) {
      setStatus(error.message || 'Could not export the asset package.', true);
    }
    return;
  }
  commitAllInputs();
  const normalized = normalizeAssetDefinition(definition);
  const message = {
    type: 'shipwreck-asset-apply',
    assetDefinition: normalized,
    fileName: modelFileName,
    modelBuffer: modelBytes.slice(0),
  };
  const targetOrigin = window.location.protocol === 'file:' ? '*' : window.location.origin;
  window.opener.postMessage(message, targetOrigin, [message.modelBuffer]);
  setStatus('Asset sent to the game. Switch back to the game window to see the result.');
}

function saveSelectedPart() {
  const nodePath = selectedNodePath || 'root';
  const existing = definition.parts.find((part) => part.nodePath === nodePath);
  if (!existing && definition.parts.length >= 128) {
    setStatus('An asset can have at most 128 configured parts.', true);
    return;
  }
  const part = {
    id: existing?.id || `part-${Date.now()}`,
    name: $('part-name').value.trim() || 'Custom Part',
    nodePath,
    hitPoints: Number($('part-hp').value),
    armorRating: Number($('part-armor').value),
    collisionRadius: Number($('part-radius').value),
    breakable: $('part-breakable').checked,
    revealWhenDestroyed: $('part-reveal').checked,
  };
  if (existing) Object.assign(existing, part);
  else definition.parts.push(part);
  definition = normalizeAssetDefinition(definition);
  renderSelectedPart();
  setStatus(`Saved part configuration for ${nodePath}.`);
}

function removeSelectedPart() {
  const index = definition.parts.findIndex((part) => part.nodePath === selectedNodePath);
  if (index < 0) return;
  definition.parts.splice(index, 1);
  renderSelectedPart();
  setStatus('Part configuration removed.');
}

function populateControls() {
  populateSelect($('hp-entity'), ENTITY_TYPES, (type) => ENTITY_LABELS[type]);
  populateSelect($('munition-entity'), ENTITY_TYPES, (type) => ENTITY_LABELS[type]);
  populateSelect($('trigger-entity'), ENTITY_TYPES, (type) => ENTITY_LABELS[type]);
  populateSelect($('trigger-event'), ASSET_EVENTS, (event) => TRIGGER_LABELS[event]);
  populateSelect($('trigger-action'), ASSET_ACTIONS, (action) => action.replaceAll('_', ' '));

  $('load-model').addEventListener('click', () => $('model-file').click());
  $('load-package').addEventListener('click', () => $('package-file').click());
  $('model-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      await loadModelBuffer(await readFileAsArrayBuffer(file), file.name);
    } catch (error) {
      setStatus(error.message || 'Could not load the GLB model.', true);
    }
  });
  $('package-file').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      await openPackage(file);
    } catch (error) {
      setStatus(error.message || 'Could not open the asset package.', true);
    }
  });
  $('export-package').addEventListener('click', () => {
    try {
      downloadPackage();
    } catch (error) {
      setStatus(error.message || 'Could not export the asset package.', true);
    }
  });
  $('apply-game').addEventListener('click', applyToGame);
  $('close-window').addEventListener('click', () => window.close());
  $('play-animation').addEventListener('click', () => playAnimation($('preview-animation').value));
  $('stop-animation').addEventListener('click', () => {
    if (currentAnimation) currentAnimation.fadeOut(0.12);
    currentAnimation = null;
  });
  $('save-part').addEventListener('click', saveSelectedPart);
  $('remove-part').addEventListener('click', removeSelectedPart);
  $('add-hardpoint').addEventListener('click', addHardpoint);
  $('delete-hardpoint').addEventListener('click', deleteHardpoint);
  $('add-munition').addEventListener('click', addMunition);
  $('delete-munition').addEventListener('click', deleteMunition);
  $('add-trigger').addEventListener('click', addOrUpdateTrigger);
  $('delete-trigger').addEventListener('click', deleteTrigger);
  $('apply-rules').addEventListener('click', () => {
    try {
      const triggers = JSON.parse($('rule-json').value);
      if (!Array.isArray(triggers)) throw new Error('Trigger JSON must be an array.');
      definition = normalizeAssetDefinition({ ...definition, triggers });
      selectedTriggerIndex = -1;
      renderTriggers();
      setStatus('Trigger JSON validated and applied.');
    } catch (error) {
      setStatus(`Trigger JSON error: ${error.message}`, true);
    }
  });

  for (const id of ['asset-name', 'asset-hp', 'asset-armor', 'physics-mode', 'physics-mass', 'physics-drag',
    'physics-lift', 'physics-buoyancy', 'running-gear', 'wheel-count', 'tread-count',
    'suspension-spring', 'suspension-damping', 'suspension-travel']) {
    $(id).addEventListener('input', syncDefinitionFromForm);
    $(id).addEventListener('change', syncDefinitionFromForm);
  }
  for (const id of ['hp-name', 'hp-entity', 'hp-node', 'hp-x', 'hp-y', 'hp-z', 'hp-dx', 'hp-dy', 'hp-dz',
    'hp-velocity', 'hp-impact', 'hp-cooldown', 'hp-spread']) {
    $(id).addEventListener('input', syncHardpointForm);
    $(id).addEventListener('change', () => {
      syncHardpointForm();
      renderHardpoints();
    });
  }
  for (const id of ['munition-name', 'munition-entity', 'munition-velocity', 'munition-impact',
    'munition-radius', 'munition-life', 'munition-homing']) {
    $(id).addEventListener('input', syncMunitionForm);
    $(id).addEventListener('change', () => {
      syncMunitionForm();
      renderMunitions();
    });
  }
  for (const id of ['calc-armor', 'calc-impact', 'calc-angle']) {
    $(id).addEventListener('input', updateArmorCalculator);
  }
  window.addEventListener('resize', resizePreview);
}

populateControls();
selectedHardpointIndex = definition.hardpoints.length ? 0 : -1;
selectedMunitionIndex = definition.munitions.length ? 0 : -1;
renderDefinitionForm();
resizePreview();
animate();
