(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const canvas = $('stage');
  const ctx = canvas.getContext('2d', { alpha: false });
  const fileInput = $('file');
  const W = 1000, H = 620;
  const SAMPLE_W = 280, SAMPLE_H = 210;
  let image = null, drones = [], frame = 0, raf = 0, playing = false;
  let lastFrame = 0, scale = 1;

  const stars = Array.from({ length: 95 }, (_, i) => ({
    x: (i * 197.3) % W, y: (i * 83.7) % H, a: .18 + (i % 5) * .07
  }));

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.35);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.width * (H / W) * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    scale = width / W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    draw();
  }

  function drawBackground() {
    const sky = $('sky').value;
    ctx.fillStyle = sky === 'purple' ? '#100b25' : sky === 'black' ? '#000' : '#030611';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(190,215,255,.45)';
    for (const s of stars) {
      ctx.globalAlpha = s.a;
      ctx.fillRect(s.x, s.y, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  function buildDrones() {
    if (!image) return;
    const sample = document.createElement('canvas');
    sample.width = SAMPLE_W;
    sample.height = SAMPLE_H;
    const sampleCtx = sample.getContext('2d', { willReadFrequently: true });
    const fit = Math.min(260 / image.width, 190 / image.height);
    const w = image.width * fit, h = image.height * fit;
    sampleCtx.clearRect(0, 0, SAMPLE_W, SAMPLE_H);
    sampleCtx.drawImage(image, (SAMPLE_W - w) / 2, (SAMPLE_H - h) / 2, w, h);

    let pixels;
    try {
      pixels = sampleCtx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
    } catch (err) {
      $('status').textContent = 'IMAGE COULD NOT BE READ';
      return;
    }

    const usable = [];
    for (let y = 0; y < SAMPLE_H; y += 1) {
      for (let x = 0; x < SAMPLE_W; x += 1) {
        const i = (y * SAMPLE_W + x) * 4;
        const brightness = pixels[i] + pixels[i + 1] + pixels[i + 2];
        if (pixels[i + 3] > 70 && brightness > 24) {
          usable.push({ x: 360 + x, y: 205 + y, r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] });
        }
      }
    }
    if (!usable.length) {
      $('status').textContent = 'NO VISIBLE IMAGE DETAILS';
      return;
    }

    const count = Number($('count').value);
    // Every drone starts at a different point in the sky and flies to its
    // assigned pixel. The starting positions are generated once per show.
    drones = Array.from({ length: count }, () => {
      const p = usable[Math.floor(Math.random() * usable.length)];
      return {
        ...p,
        startX: Math.random() * W,
        startY: Math.random() * H,
        phase: Math.random() * Math.PI * 2,
        drift: 1.2 + Math.random() * 2.8
      };
    });
    frame = 0;
    $('status').textContent = 'DRONES TAKING FORMATION';
    $('play').disabled = false;
    $('download').disabled = false;
    draw();
  }

  function droneColor(p, mode) {
    if (mode === 'warm') return '#fff0d2';
    if (mode === 'cyan') return '#7ffaff';
    if (mode === 'gold') return '#ffd36a';
    if (mode === 'rainbow') return 'hsl(' + ((p.x / W * 360 + frame * .45) % 360) + ',95%,72%)';
    return 'rgb(' + p.r + ',' + p.g + ',' + p.b + ')';
  }

  function draw() {
    drawBackground();
    if (!image || !drones.length) {
      ctx.fillStyle = '#aab6d0';
      ctx.textAlign = 'center';
      ctx.font = '22px system-ui, sans-serif';
      ctx.fillText('Choose a photo to build your drone show', W / 2, H / 2);
      return;
    }

    const speed = Number($('speed').value);
    const mode = $('color').value;
    // A five-second flight-in, followed by a gentle hover in formation.
    const rawProgress = Math.min(frame / 150, 1);
    const progress = 1 - Math.pow(1 - rawProgress, 3); // ease-out cubic

    // Soft halo pass without per-drone shadowBlur (expensive on phones).
    ctx.globalAlpha = .18;
    ctx.fillStyle = '#b8eaff';
    ctx.beginPath();
    for (const p of drones) {
      const x = p.startX + (p.x - p.startX) * progress;
      const y = p.startY + (p.y - p.startY) * progress;
      const hoverX = rawProgress >= 1 ? Math.sin(frame * .018 * speed + p.phase) * p.drift : 0;
      const hoverY = rawProgress >= 1 ? Math.cos(frame * .014 * speed + p.phase) * p.drift * .35 : 0;
      ctx.moveTo(x + hoverX + 4.1, y + hoverY);
      ctx.arc(x + hoverX, y + hoverY, 4.1, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.globalAlpha = 1;
    for (const p of drones) {
      const x = p.startX + (p.x - p.startX) * progress;
      const y = p.startY + (p.y - p.startY) * progress;
      const hoverX = rawProgress >= 1 ? Math.sin(frame * .018 * speed + p.phase) * p.drift : 0;
      const hoverY = rawProgress >= 1 ? Math.cos(frame * .014 * speed + p.phase) * p.drift * .35 : 0;
      ctx.beginPath();
      ctx.fillStyle = droneColor(p, mode);
      ctx.arc(x + hoverX, y + hoverY, 2.2 + (p.phase % 1) * .65, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(220,232,255,.75)';
    ctx.font = '12px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(rawProgress < 1 ? 'DRONES FLYING INTO FORMATION' : drones.length.toLocaleString() + ' DRONES IN FORMATION', 24, H - 22);
  }

  function stopAnimation() {
    playing = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function animate(now) {
    if (!playing) return;
    raf = requestAnimationFrame(animate);
    if (now - lastFrame < 33) return; // cap at ~30 FPS for smoother mobile use
    lastFrame = now;
    frame++;
    draw();
  }

  function play() {
    if (!image || !drones.length) return;
    stopAnimation();
    playing = true;
    frame = 0;
    lastFrame = 0;
    raf = requestAnimationFrame(animate);
    $('status').textContent = 'SHOW PLAYING';
  }

  fileInput.addEventListener('change', event => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      $('status').textContent = 'PLEASE SELECT JPG, PNG OR WEBP';
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      $('status').textContent = 'IMAGE MUST BE UNDER 12 MB';
      return;
    }

    stopAnimation();
    $('status').textContent = 'BUILDING YOUR SHOW…';
    $('play').disabled = true;
    $('download').disabled = true;
    const objectUrl = URL.createObjectURL(file);
    const nextImage = new Image();
    nextImage.onload = () => {
      image = nextImage;
      buildDrones();
      URL.revokeObjectURL(objectUrl);
      if (drones.length) play();
    };
    nextImage.onerror = () => {
      $('status').textContent = 'COULD NOT LOAD THIS IMAGE';
      URL.revokeObjectURL(objectUrl);
    };
    nextImage.src = objectUrl;
  });

  $('count').addEventListener('input', () => {
    $('countVal').textContent = Number($('count').value).toLocaleString();
  });
  $('count').addEventListener('change', () => {
    if (image) {
      stopAnimation();
      buildDrones();
      play();
    }
  });
  $('speed').addEventListener('input', () => {
    $('speedVal').textContent = Number($('speed').value).toFixed(1) + '×';
  });
  $('color').addEventListener('change', draw);
  $('sky').addEventListener('change', draw);
  $('play').addEventListener('click', play);

  $('download').addEventListener('click', () => {
    if (!image || !drones.length) return;
    const wasPlaying = playing;
    stopAnimation();
    draw();
    try {
      const link = document.createElement('a');
      link.download = 'skycanvas-drone-show.png';
      link.href = canvas.toDataURL('image/png');
      link.click();
    } catch (err) {
      $('status').textContent = 'DOWNLOAD FAILED — PLEASE TRY AGAIN';
    }
    if (wasPlaying) play();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAnimation();
    else if (image && drones.length) play();
  });

  if ('ResizeObserver' in window) {
    new ResizeObserver(resizeCanvas).observe(canvas);
  } else {
    window.addEventListener('resize', resizeCanvas);
  }
  resizeCanvas();
})();