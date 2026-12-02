// 音はすべて Web Audio で合成。最初の操作で音声を開始する。
window.Sound = (() => {
  let ctx, master, lastRub = 0, active=true;
  const sources=new Set();
  function track(node,outputs=[]){sources.add(node);node.onended=()=>{sources.delete(node);node.disconnect();outputs.forEach(n=>n.disconnect())};return node}
  function stopAll(){for(const node of sources){try{node.stop()}catch{}}sources.clear()}
  function beep(freq=660,dur=.1){if(!ctx||!active)return;let o=ctx.createOscillator(),g=ctx.createGain(),t=ctx.currentTime;o.frequency.value=freq;g.gain.setValueAtTime(.12,t);g.gain.exponentialRampToValueAtTime(.0001,t+dur);o.connect(g).connect(ctx.destination);track(o,[g]);o.start(t);o.stop(t+dur)}
  let enabled = true;
  try { enabled = localStorage.getItem('pack-sound') !== 'off'; } catch (_) {}
  function unlock(shared) {
    try {
      if (!ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        ctx = shared || new Audio(); master = ctx.createGain(); master.gain.value = 0.35;
        master.connect(ctx.destination);
      }
      if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
    } catch (_) {}
  }
  function toggle() {
    enabled = !enabled;
    try { localStorage.setItem('pack-sound', enabled ? 'on' : 'off'); } catch (_) {}
    if (enabled) unlock();
    return enabled;
  }
  function tone(freq, length, volume = .12, type = 'sine', delay = 0, endFreq = freq) {
    if (!ctx || !enabled || !active) return;
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), t + length);
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + .008); g.gain.exponentialRampToValueAtTime(.0001, t + length);
    o.connect(g); g.connect(master); track(o,[g]); o.start(t); o.stop(t + length + .01);
  }
  function noise(length, freq, end, volume = .12) {
    if (!ctx || !enabled || !active) return;
    const t = ctx.currentTime, buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
    const data = buffer.getChannelData(0); for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = buffer; filter.type = 'bandpass'; filter.Q.value = .7;
    filter.frequency.setValueAtTime(freq,t); filter.frequency.exponentialRampToValueAtTime(end,t+length);
    gain.gain.setValueAtTime(volume,t); gain.gain.exponentialRampToValueAtTime(.0001,t+length);
    source.connect(filter); filter.connect(gain); gain.connect(master); track(source,[filter,gain]); source.start(t); source.stop(t+length);
  }
  function rub(speed = 1) {
    if (!ctx || ctx.currentTime - lastRub < .045) return;
    lastRub = ctx.currentTime; noise(.035 + Math.min(.025, Math.abs(speed) * .004), 1200, 2200, .06);
  }
  function cut(progress) { const f=900+2600*progress; noise(.03, f, f, .05+.04*progress); }
  function slide(ms) { noise(ms/1000, 300, 1800, .05); }
  function snip() { noise(.05, 4000, 4000, .09); }
  function level(n) { tone([442*2**(-14/12), 442*2**(-7/12), 442, 442*2**(7/12)][Math.min(3, Math.max(0, n-1))], .18, .12, 'triangle'); }
  function swell() { tone(85, .28, .13, 'sine', 0, 115); }
  function tear() { noise(.23, 700, 4500, .22); }
  function whoosh() { noise(.28, 2400, 500, .16); tone(500, .19, .04, 'sine', 0, 150); }
  function flip() { noise(.12, 1700, 700, .1); }
  function swipe() { noise(.16, 2500, 700, .1); }
  function slam(star) { tone(110,.25,.18+star*.012,'sine',0,40);noise(.065,850,150,.13); }
  function hit(star) {
    tone(100, .3, .08+star*.032, 'sine', 0, 45);
    [523.25, 659.25, 783.99].slice(0,Math.min(3,star)).forEach((f,i) => tone(f, star === 5 ? 1.0 : .55, .09, 'triangle', i*.025));
    if (star === 5) [1047, 1175, 1319, 1568, 2093].forEach((f,i) => tone(f, .65, .045, 'sine', .12 + i*.085));
  }
  return {unlock, toggle, stopAll, beep, setActive(value){active=value;if(!active)stopAll()}, get activeCount(){return sources.size}, get enabled(){ return enabled; }, rub, cut, slide, snip, level, swell, tear, whoosh, flip, slam, hit, swipe};
})();
