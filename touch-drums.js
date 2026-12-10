(function (root) {
  'use strict';

  const drums = {
    L: {label: '左手', pitch: 178, snare: true},
    R: {label: '右手', pitch: 178, snare: true},
    1: {label: '1', pitch: 235},
    2: {label: '2', pitch: 195},
    3: {label: '3', pitch: 163},
    4: {label: '4', pitch: 135},
    S: {label: 'S スポック', pitch: 320},
  };
  const instruments = {snare: ['L', 'R'], tenor: ['S', '4', '2', '1', '3']};
  const tenorPhrase = ['1', '2', '3', '1', 'S', '2', '4', '3'];
  const noiseBuffers = new WeakMap();

  function validHit(hit) {
    return !!hit && typeof hit.drum === 'string' && Object.hasOwn(drums, hit.drum) &&
      typeof hit.accent === 'boolean';
  }

  function assignTenor(plan) {
    let next = 0;
    for (const beat of plan) {
      for (const event of beat.events) {
        if (!event.rest && !event.tieIn) event.drum = tenorPhrase[next++ % tenorPhrase.length];
      }
    }
    return plan;
  }

  function judge(targets) {
    const notes = targets.map(note => ({...note, done: false}));
    let matched = 0, combo = 0, feedback = '';
    function advance(time) {
      for (const note of notes) {
        if (!note.done && time > note.time + note.window) {
          note.done = true;
          combo = 0;
          feedback = 'ミス';
        }
      }
    }
    function hit(time, strike) {
      advance(time);
      let target, distance = Infinity;
      for (const note of notes) {
        const gap = Math.abs(note.time - time);
        if (!note.done && gap <= note.window && gap < distance) {
          target = note;
          distance = gap;
        }
      }
      if (!target) return;
      target.done = true;
      if (target.drum && target.drum !== strike.drum) feedback = '打面違い';
      else if (target.accent !== strike.accent) feedback = target.accent ? '強打で！' : 'タップで！';
      else {
        matched++;
        combo++;
        feedback = distance <= 0.045 ? 'ぴったり' : 'OK';
        return;
      }
      combo = 0;
    }
    return {advance, hit, result: () => ({matched, total: notes.length, combo, feedback})};
  }

  function play(context, destinations, hit, time = context.currentTime) {
    const drum = drums[hit.drum];
    const peak = hit.accent ? 0.48 : 0.13;
    const tone = context.createOscillator();
    const body = context.createGain();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(drum.pitch * 1.15, time);
    tone.frequency.exponentialRampToValueAtTime(drum.pitch, time + 0.035);
    body.gain.setValueAtTime(peak * (drum.snare ? 0.22 : 0.8), time);
    body.gain.exponentialRampToValueAtTime(0.001, time + 0.105);

    let buffer = noiseBuffers.get(context);
    if (!buffer) {
      buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.09), context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      noiseBuffers.set(context, buffer);
    }
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const attack = context.createGain();
    noise.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = drum.snare ? 2150 : 1100 + drum.pitch * 2;
    attack.gain.setValueAtTime(peak * (drum.snare ? 1 : 0.25), time);
    attack.gain.exponentialRampToValueAtTime(0.001, time + (drum.snare ? 0.075 : 0.027));

    tone.connect(body);
    noise.connect(filter).connect(attack);
    for (const destination of destinations) {
      if (destination) {
        body.connect(destination);
        attack.connect(destination);
      }
    }
    tone.onended = () => body.disconnect();
    noise.onended = () => attack.disconnect();
    tone.start(time);
    noise.start(time);
    tone.stop(time + 0.11);
    noise.stop(time + 0.09);
    return [tone, noise];
  }

  function mount(host, {onHit, onInstrument = () => {}}) {
    host.classList.add('touch-drums');
    const label = document.createElement('label');
    const instrument = document.createElement('select');
    instrument.setAttribute('aria-label', 'タッチ演奏の楽器');
    instrument.add(new Option('スネアドラム', 'snare'));
    instrument.add(new Option('テナードラム', 'tenor'));
    label.append('楽器 ', instrument);
    const pads = document.createElement('div');
    const hint = document.createElement('small');
    hint.textContent = '「タップ」は弱く、「強打」はアクセント。複数の指で同時に押せます。';
    host.replaceChildren(label, hint, pads);
    const release = new WeakMap();

    function render() {
      pads.className = 'touch-pads ' + instrument.value;
      pads.replaceChildren();
      for (const drum of instruments[instrument.value]) {
        const part = document.createElement('div');
        part.className = 'touch-pad';
        part.dataset.surface = drum;
        const name = document.createElement('strong');
        name.textContent = drums[drum].label;
        part.append(name);
        for (const accent of [false, true]) {
          const button = document.createElement('button');
          const style = accent ? '強打' : 'タップ';
          button.type = 'button';
          button.textContent = accent ? '> 強打' : style;
          button.setAttribute('aria-label', `${drums[drum].label} ${style}`);
          button.dataset.drum = drum;
          button.dataset.accent = String(accent);
          part.append(button);
        }
        pads.append(part);
      }
    }

    function strike(button) {
      if (!button) return;
      const hit = {drum: button.dataset.drum, accent: button.dataset.accent === 'true'};
      clearTimeout(release.get(button));
      button.classList.add('hit');
      release.set(button, setTimeout(() => button.classList.remove('hit'), 100));
      Promise.resolve(onHit(hit)).catch(error => { hint.textContent = '音を再生できませんでした。' + error.message; });
    }

    pads.addEventListener('pointerdown', event => {
      const button = event.target.closest('button[data-drum]');
      if (!button || event.button !== 0) return;
      event.preventDefault();
      strike(button);
    });
    pads.addEventListener('click', event => {
      if (event.detail === 0) strike(event.target.closest('button[data-drum]'));
    });
    pads.addEventListener('contextmenu', event => event.preventDefault());
    instrument.onchange = () => {
      render();
      onInstrument(instrument.value);
    };
    render();
  }

  const api = {validHit, assignTenor, judge, play, mount};
  root.EchoTouchDrums = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
