// Neon Racer 3D — real 3D city drive with Three.js r160 (ES module via dynamic import, jsDelivr -> unpkg fallback).
// Classic script (dynamic import keeps node --check happy). All models/textures built in code.
(function () {
  'use strict';

  // Endless: no win distance — drive as far as you can, difficulty keeps ramping.
  var LANES = [-3.6, 0, 3.6];
  var CDNS = [
    'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
    'https://unpkg.com/three@0.160.0/build/three.module.js'
  ];

  var scoreEl = document.getElementById('hud-score');
  var distEl = document.getElementById('hud-dist');
  var livesEl = document.getElementById('hud-lives');
  var speedEl = document.getElementById('hud-speed');
  var startBtn = document.getElementById('start-btn');
  var sensEl = document.getElementById('sens');
  var sensVal = document.getElementById('sens-val');
  var gfxEl = document.getElementById('gfx');
  var livesModeEl = document.getElementById('lives-mode');
  var sceneBox = document.getElementById('scene');
  var loadingEl = document.getElementById('loading');
  var errorEl = document.getElementById('load-error');

  var state = 'title';
  var score = 0, dist = 0, coins = 0, lives = 3, speed = 0, speedBoost = 0;
  var best = 0;
  try { best = parseInt(localStorage.getItem('neon-racer-best') || '0', 10) || 0; } catch (e) { best = 0; }
  var infiniteLives = false;
  try { infiniteLives = localStorage.getItem('neon-racer-lives') === 'inf'; } catch (e) { infiniteLives = false; }
  var muted = false, sens = 1.0, gfxMode = 'auto';
  var keys = {};
  var THREE = null, renderer = null, scene = null, camera = null, clock = null;
  var player = null, traffic = [], coinList = [], buildings = [], lights3d = [];
  var roadTex = null, roadMat = null;
  var spawnTimer = 0, coinTimer = 0, invuln = 0, shakeT = 0, time = 0, exhaustT = 0;
  var touchSteer = { active: false, id: null, lastX: 0, dx: 0 };
  var flashLight = null, headlight = null, moon = null;
  var particlePool = [];

  var audioCtx = null;
  function beep(freq, dur, type, vol) {
    if (muted) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      g.gain.value = vol || 0.07;
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) {}
  }
  function setSens(v) {
    sens = Math.max(0.5, Math.min(2, Math.round(v * 10) / 10));
    sensEl.value = String(sens);
    sensVal.textContent = sens.toFixed(1) + 'x';
  }
  sensEl.addEventListener('input', function () { setSens(parseFloat(sensEl.value)); });
  gfxEl.addEventListener('change', function () { gfxMode = gfxEl.value; applyGraphics(); });
  function setInfiniteLives(on) {
    infiniteLives = !!on;
    if (livesModeEl) livesModeEl.value = infiniteLives ? 'inf' : '3';
    try { localStorage.setItem('neon-racer-lives', infiniteLives ? 'inf' : '3'); } catch (e) {}
    updateHud();
  }
  if (livesModeEl) livesModeEl.addEventListener('change', function () { setInfiniteLives(livesModeEl.value === 'inf'); });
  function updateHud() {
    scoreEl.textContent = 'Score: ' + score;
    distEl.textContent = Math.floor(dist) + 'm';
    if (infiniteLives) { livesEl.textContent = 'Lives: \u221e'; }
    else {
      var hearts = '';
      for (var i = 0; i < 3; i++) hearts += i < lives ? '\u2665' : '\u2661';
      livesEl.textContent = 'Lives: ' + hearts;
    }
    speedEl.textContent = Math.round(speed * 3.6) + ' km/h';
  }

  function canvasTex(w, h, draw, rx, ry) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx || 1, ry || 1);
    t.anisotropy = 4;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function roadTexture() {
    return canvasTex(256, 512, function (g, w, h) {
      g.fillStyle = '#171a26'; g.fillRect(0, 0, w, h);
      for (var i = 0; i < 900; i++) {
        g.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.04) + ')';
        g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
      // edge lines (neon pink / cyan)
      g.fillStyle = '#ff2d78'; g.fillRect(6, 0, 5, h);
      g.fillStyle = '#22d3ee'; g.fillRect(w - 11, 0, 5, h);
      // lane dashes
      g.fillStyle = '#e8ecff';
      [w * 0.36, w * 0.64].forEach(function (x) {
        for (var y = 0; y < h; y += 128) g.fillRect(x - 3, y + 20, 6, 64);
      });
    }, 1, 14);
  }
  function buildingTexture(base, lit) {
    return canvasTex(256, 256, function (g, w, h) {
      g.fillStyle = base; g.fillRect(0, 0, w, h);
      for (var y = 14; y < h - 14; y += 30) {
        for (var x = 14; x < w - 14; x += 30) {
          g.fillStyle = Math.random() < 0.5 ? lit : 'rgba(8,10,24,0.95)';
          g.fillRect(x, y, 18, 20);
        }
      }
    });
  }
  function skyTexture() {
    return canvasTex(1024, 512, function (g, w, h) {
      var grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#04060f'); grad.addColorStop(0.5, '#0d1533');
      grad.addColorStop(0.68, '#3b2a63'); grad.addColorStop(0.8, '#1a1030');
      grad.addColorStop(1, '#0a0818');
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
      for (var i = 0; i < 300; i++) {
        g.fillStyle = 'rgba(255,255,255,' + (0.3 + Math.random() * 0.7) + ')';
        var s = Math.random() * 2 + 0.5;
        g.fillRect(Math.random() * w, Math.random() * h * 0.5, s, s);
      }
      var moon = g.createRadialGradient(w * 0.22, h * 0.3, 4, w * 0.22, h * 0.3, 70);
      moon.addColorStop(0, 'rgba(230,240,255,0.95)'); moon.addColorStop(0.3, 'rgba(200,220,255,0.5)');
      moon.addColorStop(1, 'rgba(200,220,255,0)');
      g.fillStyle = moon; g.fillRect(0, 0, w, h);
    });
  }

  function makeCar(color, neon) {
    var grp = new THREE.Group();
    var bodyMat = new THREE.MeshStandardMaterial({ color: color, roughness: 0.25, metalness: 0.8 });
    var darkMat = new THREE.MeshStandardMaterial({ color: 0x0c0e18, roughness: 0.15, metalness: 0.6 });
    var body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 4.2), bodyMat);
    body.position.y = 0.55; grp.add(body);
    var cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 2.0), darkMat);
    cabin.position.set(0, 1.05, -0.2); grp.add(cabin);
    var spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.35), darkMat);
    spoiler.position.set(0, 1.0, 1.95); grp.add(spoiler);
    // wheels
    var wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.3, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    var wheels = [];
    [[-0.95, 1.35], [0.95, 1.35], [-0.95, -1.35], [0.95, -1.35]].forEach(function (p) {
      var wh = new THREE.Mesh(wheelGeo, new THREE.MeshStandardMaterial({ color: 0x0a0a12, roughness: 0.9 }));
      wh.position.set(p[0], 0.36, p[1]); grp.add(wh); wheels.push(wh);
    });
    // headlights (front = -z) and taillights
    var hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2b0, emissiveIntensity: 2.5 });
    [-0.6, 0.6].forEach(function (x) {
      var hl = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.14, 0.08), hlMat);
      hl.position.set(x, 0.6, -2.12); grp.add(hl);
      var tl = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.14, 0.08),
        new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2233, emissiveIntensity: 2 }));
      tl.position.set(x, 0.6, 2.12); grp.add(tl);
    });
    // neon underglow
    var glow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 4.8),
      new THREE.MeshBasicMaterial({ color: neon, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.rotation.x = -Math.PI / 2; glow.position.y = 0.06; grp.add(glow);
    grp.traverse(function (o) { if (o.isMesh && o !== glow) { o.castShadow = true; } });
    grp.userData.wheels = wheels;
    return grp;
  }
  function makeBuilding(side, z) {
    var h = 8 + Math.random() * 18;
    var w = 6 + Math.random() * 5;
    var colors = [['#232a4a', '#ffd166'], ['#2c2140', '#7df0ff'], ['#1d2f3a', '#ff9f6b']];
    var c = colors[Math.floor(Math.random() * colors.length)];
    var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 7),
      new THREE.MeshStandardMaterial({ map: buildingTexture(c[0], c[1]), roughness: 0.85 }));
    m.position.set(side * (11 + Math.random() * 4), h / 2, z);
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    var rim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.15, 7.2),
      new THREE.MeshStandardMaterial({ color: 0x111122, emissive: side < 0 ? 0xff2d78 : 0x22d3ee, emissiveIntensity: 1.2 }));
    rim.position.set(m.position.x, h + 0.07, z);
    scene.add(rim);
    return { mesh: m, rim: rim, side: side };
  }
  function makeStreetlight(side, z) {
    var grp = new THREE.Group();
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 6, 8),
      new THREE.MeshStandardMaterial({ color: 0x222633, roughness: 0.6, metalness: 0.7 }));
    pole.position.y = 3; grp.add(pole);
    var arm = new THREE.Mesh(new THREE.BoxGeometry(side > 0 ? -1.6 : 1.6, 0.1, 0.1),
      pole.material);
    arm.position.set(side > 0 ? -0.8 : 0.8, 5.9, 0); grp.add(arm);
    var lamp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xfff2b0, emissive: 0xffd166, emissiveIntensity: 3 }));
    lamp.position.set(side > 0 ? -1.6 : 1.6, 5.8, 0); grp.add(lamp);
    grp.position.set(side * 6.8, 0, z);
    scene.add(grp);
    return grp;
  }
  function getParticle() {
    for (var i = 0; i < particlePool.length; i++) if (!particlePool[i].mesh.visible) return particlePool[i];
    var mesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    mesh.visible = false; scene.add(mesh);
    var p = { mesh: mesh, vel: new THREE.Vector3(), life: 0, t: 0 };
    particlePool.push(p);
    return p;
  }
  function burst(x, y, z, color, n, speed) {
    for (var i = 0; i < n; i++) {
      var p = getParticle();
      p.mesh.position.set(x, y, z);
      var a = Math.random() * Math.PI * 2;
      var sp = (speed || 6) * (0.4 + Math.random());
      p.vel.set(Math.cos(a) * sp, 1 + Math.random() * 4, Math.sin(a) * sp);
      p.life = 0.5 + Math.random() * 0.5; p.t = 0;
      p.mesh.material.color.setHex(color);
      p.mesh.visible = true;
    }
  }

  function spawnTraffic() {
    var lane = LANES[Math.floor(Math.random() * LANES.length)];
    // avoid stacking the same lane right behind another car
    for (var i = 0; i < traffic.length; i++) {
      if (Math.abs(traffic[i].mesh.position.x - lane) < 1 && traffic[i].mesh.position.z < -90) return;
    }
    var colors = [0xff5d5d, 0x4cc9f0, 0xffd166, 0x9b7bff, 0xbbbbcc, 0x37e08b];
    var mesh = makeCar(colors[Math.floor(Math.random() * colors.length)], 0x22d3ee);
    mesh.position.set(lane, 0, -135);
    mesh.rotation.y = Math.PI; // face away (taillights toward player)
    scene.add(mesh);
    traffic.push({ mesh: mesh, speed: 8 + Math.random() * 6 });
  }
  function spawnCoin() {
    var mesh = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.2, 12, 24),
      new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xaa7700, emissiveIntensity: 0.8, roughness: 0.25, metalness: 0.9 }));
    mesh.position.set(LANES[Math.floor(Math.random() * LANES.length)], 1.1, -130);
    mesh.castShadow = true;
    scene.add(mesh);
    coinList.push(mesh);
  }

  function reset() {
    score = 0; dist = 0; coins = 0; lives = 3; speed = 16; speedBoost = 0;
    invuln = 0; shakeT = 0;
    traffic.forEach(function (t) { scene.remove(t.mesh); });
    coinList.forEach(function (c) { scene.remove(c); });
    traffic = []; coinList = [];
    particlePool.forEach(function (p) { p.mesh.visible = false; });
    player.x = 0; player.mesh.position.set(0, 0, 0); player.mesh.rotation.y = 0;
    spawnTimer = 1; coinTimer = 0.6;
    updateHud();
  }
  function startGame() { if (!THREE) return; reset(); state = 'playing'; startBtn.textContent = 'Restart'; loadingEl.classList.add('hidden'); beep(520, 0.12, 'square', 0.06); }
  function endGame() {
    state = 'over';
    if (score > best) { best = score; try { localStorage.setItem('neon-racer-best', String(best)); } catch (e) {} }
    beep(140, 0.4, 'sawtooth', 0.08);
  }

  function update(dt) {
    time += dt;
    if (invuln > 0) invuln -= dt;
    if (shakeT > 0) shakeT -= dt;
    // speed: base ramps with distance FOREVER — no cap, it never stops climbing. Up/Down adjust on top.
    var target = 16 + dist / 100 + speedBoost;
    speed += (target - speed) * Math.min(1, dt * 1.5);
    if (keys.ArrowUp || keys.w) speedBoost = Math.min(6, speedBoost + 8 * dt);
    else if (keys.ArrowDown || keys.s) speedBoost = Math.max(-6, speedBoost - 8 * dt);
    else speedBoost *= (1 - dt);
    dist += speed * dt;
    score = Math.floor(dist) + coins * 50;
    // steering
    var steer = 0;
    if (keys.ArrowLeft || keys.a) steer -= 1;
    if (keys.ArrowRight || keys.d) steer += 1;
    if (touchSteer.active) steer += touchSteer.dx * 2;
    player.x += steer * 9 * sens * dt;
    player.x = Math.max(-4.6, Math.min(4.6, player.x));
    player.mesh.position.x = player.x;
    player.mesh.rotation.y = -steer * 0.14 - (player.x * 0.02);
    player.mesh.userData.wheels.forEach(function (w) { w.rotation.x += speed * dt * 2; });
    // road scroll + fog speed feel
    roadTex.offset.y += (speed * dt) / 20;
    var fov = Math.min(95, 62 + speed * 0.45); // FOV itself is capped so the camera stays sane at extreme speed; speed is not capped
    if (Math.abs(camera.fov - fov) > 0.3) { camera.fov = fov; camera.updateProjectionMatrix(); }

    // exhaust
    exhaustT -= dt;
    if (exhaustT <= 0) {
      exhaustT = 0.08;
      burst(player.x, 0.35, 2.2, 0x8899aa, 1, 1.5);
    }

    // spawn
    spawnTimer -= dt;
    if (spawnTimer <= 0) { spawnTraffic(); spawnTimer = Math.max(0.45, 1.5 - dist / 1500); }
    coinTimer -= dt;
    if (coinTimer <= 0) { spawnCoin(); coinTimer = 1.4 + Math.random(); }

    // move world objects toward player
    traffic.forEach(function (t) { t.mesh.position.z += (speed - t.speed) * dt; });
    coinList.forEach(function (c) { c.position.z += speed * dt; c.rotation.y += dt * 4; });
    buildings.forEach(function (b) {
      b.mesh.position.z += speed * dt; b.rim.position.z = b.mesh.position.z;
      if (b.mesh.position.z > 15) {
        b.mesh.position.z = -145 - Math.random() * 10;
        b.rim.position.z = b.mesh.position.z;
      }
    });
    lights3d.forEach(function (l) {
      l.position.z += speed * dt;
      if (l.position.z > 15) l.position.z -= 162;
    });

    // traffic: despawn + crash
    for (var i = traffic.length - 1; i >= 0; i--) {
      var t = traffic[i];
      if (t.mesh.position.z > 16) { scene.remove(t.mesh); traffic.splice(i, 1); continue; }
      var dx = t.mesh.position.x - player.x, dz = t.mesh.position.z - 0;
      if (invuln <= 0 && Math.abs(dx) < 1.7 && Math.abs(dz) < 3.6) {
        if (!infiniteLives) lives -= 1; // Infinite Lives mode: crashes never cost a life, you can never game over
        invuln = 2; shakeT = 0.4; speed *= 0.85; // crash dips the speed a little, it never stops you
        burst(player.x, 1, 0, 0xff6b6b, 24, 9);
        burst(player.x, 1, 0, 0xffd166, 14, 7);
        flashLight.position.set(player.x, 3, 0); flashLight.intensity = 50;
        setTimeout(function () { flashLight.intensity = 0; }, 150);
        beep(120, 0.25, 'sawtooth', 0.09);
        scene.remove(t.mesh); traffic.splice(i, 1);
        updateHud();
        if (lives <= 0) { lives = 0; updateHud(); endGame(); return; }
      }
    }
    // coins
    for (var j = coinList.length - 1; j >= 0; j--) {
      var c = coinList[j];
      if (c.position.z > 16) { scene.remove(c); coinList.splice(j, 1); continue; }
      if (Math.abs(c.position.x - player.x) < 1.3 && Math.abs(c.position.z) < 2.2) {
        coins += 1; score += 50;
        burst(c.position.x, 1.1, c.position.z, 0xffd166, 12, 5);
        beep(880, 0.09, 'sine', 0.07);
        setTimeout(function () { beep(1320, 0.08, 'sine', 0.05); }, 60);
        scene.remove(c); coinList.splice(j, 1);
        updateHud();
      }
    }
    // invulnerability blink
    player.mesh.visible = !(invuln > 0 && Math.floor(invuln * 10) % 2 === 0);
    // particles
    particlePool.forEach(function (p) {
      if (!p.mesh.visible) return;
      p.t += dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.position.z += speed * dt * 0.6;
      if (p.t >= p.life) p.mesh.visible = false;
    });
    updateHud();
  }

  function drawOverlay(text, sub, color) {
    var el = document.getElementById('end-screen');
    if (!el) {
      el = document.createElement('div');
      el.id = 'end-screen'; el.className = 'overlay';
      sceneBox.appendChild(el);
    }
    el.innerHTML = '<div style="color:' + color + ';font-size:44px">' + text + '</div><div class="sub">' + sub + '</div>';
    el.classList.remove('hidden');
  }
  function hideOverlay() {
    var el = document.getElementById('end-screen');
    if (el) el.classList.add('hidden');
  }

  function animate() {
    requestAnimationFrame(animate);
    var dt = Math.min(0.05, clock.getDelta());
    if (state === 'playing') update(dt);
    else time += dt;
    // chase camera
    var shakeX = (Math.random() - 0.5) * (shakeT > 0 ? 0.6 : 0);
    var px = player ? player.x : 0;
    camera.position.lerp(new THREE.Vector3(px * 0.55 + shakeX, 5.4, 9.5), 0.1);
    camera.lookAt(px * 0.7, 1.1, -12);
    if (state === 'title') {
      // slow cinematic pan across the city
      camera.position.set(Math.sin(time * 0.1) * 6, 6, 10);
      camera.lookAt(0, 1, -20);
    }
    if (state === 'over') drawOverlay('GAME OVER', 'Crashed out at ' + Math.floor(dist) + 'm — Score: ' + score + ' • Best: ' + best + '<br>Press Enter or tap Play to try again', '#ff6b6b');
    else if (state === 'paused') drawOverlay('PAUSED', 'Press P to keep driving', '#ffffff');
    else hideOverlay();
    renderer.render(scene, camera);
  }

  function applyGraphics() {
    if (!renderer) return;
    var small = window.innerWidth < 700;
    var ultra = gfxMode === 'ultra' || (gfxMode === 'auto' && !small);
    var low = gfxMode === 'low';
    renderer.setPixelRatio(low ? 1 : Math.min(window.devicePixelRatio || 1, ultra ? 2 : 1.5));
    renderer.shadowMap.enabled = !low;
    var size = low ? 1024 : (ultra ? 2048 : 1024);
    if (moon) { moon.shadow.mapSize.set(size, size); if (moon.shadow.map) { moon.shadow.map.dispose(); moon.shadow.map = null; } }
    onResize();
  }
  function onResize() {
    if (!renderer) return;
    var w = sceneBox.clientWidth, h = sceneBox.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function init(t) {
    THREE = t;
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    sceneBox.appendChild(renderer.domElement);
    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x0a0e24, 45, 135);
    camera = new THREE.PerspectiveCamera(62, 16 / 10, 0.1, 400);
    camera.position.set(0, 5.4, 9.5);
    clock = new THREE.Clock();

    var sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 20),
      new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false }));
    scene.add(sky);
    scene.add(new THREE.HemisphereLight(0x8899ff, 0x0a0a14, 0.7));
    moon = new THREE.DirectionalLight(0xaabbff, 1.4);
    moon.position.set(-18, 32, -10);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    moon.shadow.camera.left = -25; moon.shadow.camera.right = 25;
    moon.shadow.camera.top = 30; moon.shadow.camera.bottom = -30;
    moon.shadow.camera.far = 120; moon.shadow.bias = -0.0004;
    moon.target.position.set(0, 0, -20);
    scene.add(moon); scene.add(moon.target);
    flashLight = new THREE.PointLight(0xffaa33, 0, 30);
    scene.add(flashLight);

    // road
    roadTex = roadTexture();
    roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.9, metalness: 0.1 });
    var road = new THREE.Mesh(new THREE.PlaneGeometry(12, 300), roadMat);
    road.rotation.x = -Math.PI / 2; road.position.z = -120;
    road.receiveShadow = true;
    scene.add(road);
    // sidewalks / ground
    [-1, 1].forEach(function (s) {
      var g = new THREE.Mesh(new THREE.PlaneGeometry(14, 300),
        new THREE.MeshStandardMaterial({ color: 0x11141f, roughness: 1 }));
      g.rotation.x = -Math.PI / 2;
      g.position.set(s * 13, -0.02, -120);
      g.receiveShadow = true;
      scene.add(g);
    });

    // city: buildings + streetlights down both sides
    for (var z = -140; z < 15; z += 13) {
      buildings.push(makeBuilding(-1, z + Math.random() * 4));
      buildings.push(makeBuilding(1, z + 6 + Math.random() * 4));
    }
    for (var lz = -150; lz < 15; lz += 18) {
      lights3d.push(makeStreetlight(-1, lz));
      lights3d.push(makeStreetlight(1, lz + 9));
    }

    // player car
    var mesh = makeCar(0xff2d78, 0xff2d78);
    scene.add(mesh);
    player = { mesh: mesh, x: 0 };
    headlight = new THREE.SpotLight(0xfff2b0, 120, 45, 0.55, 0.5, 1.2);
    headlight.position.set(0, 1, -2);
    headlight.target.position.set(0, 0, -25);
    mesh.add(headlight); mesh.add(headlight.target);

    applyGraphics();
    window.addEventListener('resize', onResize);
    loadingEl.classList.add('hidden');
    animate();
  }

  async function loadThree() {
    for (var i = 0; i < CDNS.length; i++) {
      try {
        var mod = await import(CDNS[i]);
        if (mod && (mod.Scene || mod.default)) return mod;
      } catch (e) { /* try next CDN */ }
    }
    return null;
  }

  // touch steer: horizontal drag
  sceneBox.addEventListener('touchstart', function (e) {
    e.preventDefault();
    if (state === 'title' || state === 'over') { startGame(); return; }
    var t = e.changedTouches[0];
    touchSteer.active = true; touchSteer.id = t.identifier; touchSteer.lastX = t.clientX; touchSteer.dx = 0;
  }, { passive: false });
  sceneBox.addEventListener('touchmove', function (e) {
    e.preventDefault();
    for (var i = 0; i < e.changedTouches.length; i++) {
      var t = e.changedTouches[i];
      if (touchSteer.active && t.identifier === touchSteer.id) {
        touchSteer.dx = Math.max(-1, Math.min(1, (t.clientX - touchSteer.lastX) / 40));
        touchSteer.lastX = t.clientX;
      }
    }
  }, { passive: false });
  sceneBox.addEventListener('touchend', function (e) {
    for (var i = 0; i < e.changedTouches.length; i++) {
      if (touchSteer.active && e.changedTouches[i].identifier === touchSteer.id) {
        touchSteer.active = false; touchSteer.dx = 0;
      }
    }
  });

  window.addEventListener('keydown', function (e) {
    keys[e.key.length === 1 ? e.key.toLowerCase() : e.key] = true;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (state === 'title' || state === 'over') startGame();
    }
    if (e.key === '[') setSens(sens - 0.1);
    if (e.key === ']') setSens(sens + 0.1);
    if ((e.key === 'p' || e.key === 'P') && (state === 'playing' || state === 'paused')) {
      state = state === 'playing' ? 'paused' : 'playing';
      if (state === 'paused') drawOverlay('PAUSED', 'Press P to keep driving', '#ffffff');
      else hideOverlay();
    }
    if (e.key === 'm' || e.key === 'M') muted = !muted;
    if (e.key === 'l' || e.key === 'L') setInfiniteLives(!infiniteLives);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].indexOf(e.key) >= 0) e.preventDefault();
  });
  window.addEventListener('keyup', function (e) { keys[e.key.length === 1 ? e.key.toLowerCase() : e.key] = false; });
  startBtn.addEventListener('click', function () {
    if (!THREE) { loadThree().then(function (m) { if (m) init(m); else errorEl.classList.remove('hidden'); }); return; }
    startGame();
  });

  setSens(1.0);
  if (livesModeEl) livesModeEl.value = infiniteLives ? 'inf' : '3';
  updateHud();
  loadThree().then(function (mod) {
    if (mod) init(mod);
    else { loadingEl.classList.add('hidden'); errorEl.classList.remove('hidden'); }
  });
})();
