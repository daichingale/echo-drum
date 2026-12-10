(() => {
  'use strict';
  const assets = 'https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1675465747/';
  let loader;
  function loadModel() {
    if (window.SelfieSegmentation) return Promise.resolve(window.SelfieSegmentation);
    if (!loader) loader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = assets + 'selfie_segmentation.js';
      const timer = setTimeout(failed, 18000);
      function failed() {
        clearTimeout(timer);
        script.remove();
        reject(Error('背景処理を読み込めませんでした。通信を確認してください。'));
      }
      script.onload = () => {
        if (!window.SelfieSegmentation) { failed(); return; }
        clearTimeout(timer);
        resolve(window.SelfieSegmentation);
      };
      script.onerror = failed;
      document.head.append(script);
    }).catch(error => { loader = undefined; throw error; });
    return loader;
  }

  function cover(ctx, image, width, height) {
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  }

  function mount(container, {passThrough = false} = {}) {
    container.innerHTML = `<label>背景エフェクト <select aria-label="背景エフェクト">
      <option value="off">なし</option><option value="blur">ぼかし</option>
      <option value="strong">強いぼかし</option><option value="solid">背景を隠す</option>
      <option value="image">画像に差し替え</option>
    </select></label> <label hidden>背景色 <input type="color" value="#202b40" aria-label="背景色"></label>
    <label hidden>背景画像 <input type="file" accept="image/*" aria-label="背景画像"></label>
    <small role="status" style="display:block"></small>`;
    const select = container.querySelector('select');
    const color = container.querySelector('input[type=color]');
    const file = container.querySelector('input[type=file]');
    const status = container.querySelector('small');
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    const blurSupported = 'filter' in ctx;
    let video, mirror = false, frame, busy = false, failed = false, model, background;
    let last = -Infinity, generation = 0;

    function clear() {
      ctx.fillStyle = '#161d29';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    function draw(image, mask) {
      const {width, height} = canvas;
      ctx.save();
      if (mirror) { ctx.translate(width, 0); ctx.scale(-1, 1); }
      if (!mask) ctx.drawImage(image, 0, 0, width, height);
      else {
        ctx.drawImage(mask, 0, 0, width, height);
        ctx.globalCompositeOperation = 'source-in';
        ctx.drawImage(image, 0, 0, width, height);
        ctx.globalCompositeOperation = 'destination-over';
        if (blurSupported && (select.value === 'blur' || select.value === 'strong')) {
          const blur = select.value === 'strong' ? 20 : 9;
          ctx.filter = `blur(${blur}px)`;
          ctx.drawImage(image, -blur * 2, -blur * 2, width + blur * 4, height + blur * 4);
          ctx.filter = 'none';
        } else if (select.value === 'image' && background) {
          if (mirror) { ctx.translate(width, 0); ctx.scale(-1, 1); }
          cover(ctx, background, width, height);
        }
        ctx.fillStyle = color.value;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }

    async function processFrame(input, revision) {
      if (!model) {
        const Model = await loadModel();
        if (revision !== generation) return;
        model = new Model({locateFile: name => assets + name});
        model.setOptions({modelSelection:1});
      }
      model.onResults(result => {
        if (generation !== revision || select.value === 'off') return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        draw(result.image, result.segmentationMask);
        if (select.value === 'image' && !background) status.textContent = '背景画像を選択してください。';
        else if (!blurSupported && (select.value === 'blur' || select.value === 'strong')) status.textContent = 'このブラウザでは単色の背景を表示します。';
        else status.textContent = '';
      });
      await model.send({image:input});
    }

    function loop(now) {
      if (!video) return;
      frame = requestAnimationFrame(loop);
      if (video.readyState < 2 || now - last < (select.value === 'off' ? 32 : 41)) return;
      last = now;
      if (select.value === 'off') { if (passThrough) draw(video); return; }
      if (busy || failed) return;
      busy = true;
      const revision = generation;
      processFrame(video, revision).catch(error => {
        if (revision !== generation) return;
        failed = true;
        clear();
        status.textContent = '背景エフェクトを利用できません。切り替えて再試行してください。' + (error?.message || '');
      }).finally(() => { busy = false; });
    }

    select.onchange = () => {
      generation++;
      failed = false;
      color.parentElement.hidden = select.value !== 'solid';
      file.parentElement.hidden = select.value !== 'image';
      clear();
      status.textContent = select.value === 'off' ? '' : video ? '背景エフェクトを準備中…' : 'カメラ接続後に適用します。';
    };
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) return;
      const url = URL.createObjectURL(selected), image = new Image();
      image.src = url;
      try { await image.decode(); if (file.files[0] === selected) background = image; }
      catch { status.textContent = 'この画像を読み込めませんでした。'; }
      finally { URL.revokeObjectURL(url); }
    };
    return {
      canvas,
      get active() { return select.value !== 'off'; },
      start(input, flip = false) {
        video = input;
        mirror = flip;
        if (input.videoWidth && input.videoHeight) {
          const factor = Math.min(1, 960 / Math.max(input.videoWidth, input.videoHeight));
          canvas.width = Math.round(input.videoWidth * factor);
          canvas.height = Math.round(input.videoHeight * factor);
        }
        select.onchange();
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(loop);
      },
      stop() {
        generation++;
        cancelAnimationFrame(frame);
        video = undefined;
        clear();
      },
    };
  }
  window.EchoCameraEffects = {mount};
})();
