// 段に組んだ五線。score.mjs の元データを、渡された幅に合わせて複数段の SVG 文字列にする。
// 音・指・弦・ポジションは score.mjs と marks.mjs の値だけを使い、新しい運指は作らない。
import {STRINGS, diatonic, pitchLabel} from './score.mjs';
import {CLEF_PATH, SHARP_PATH, NATURAL_PATH, FLAGS, NOTEHEAD_BLACK, NOTEHEAD_HALF} from './glyphs.mjs';
import {markFor, POSITION_NAMES} from './marks.mjs';

const FONT = "system-ui, -apple-system, 'Hiragino Sans', 'Noto Sans CJK JP', sans-serif";

const SPACE = 12;          // 五線の線の間隔
const HALF = 6;            // 線と線の半分（音の高さの刻み）
const REF = diatonic('E4'); // 一番下の線＝E4
const INK = '#283b31';
const SOFT = '#8b948b';
const STAFF = '#b8c1b6';
const LEDGER = '#53634f';

const PER_NOTE = 34;       // 1段に入れる量の目安（音1つ）
const HEAD = 62;           // ト音記号＋調号の幅
const TIME_W = 16;         // 拍子記号の幅
const LEAD = 12;           // 段の左端から最初の音まで
const RIGHT_PAD = 10;
const STAFF_LEFT = 6;

// 数字と札は音ごとに配置し、外端を測って段の余白を決める。
const BADGE_HEIGHT = 23;
const MUSIC_GAP = 8; // 音符・連桁の外端から音名までの余白
const isShift = e => {
  const mk = markFor(e);
  return typeof mk?.shiftTo === 'number' && typeof mk?.shiftFrom === 'number';
};
const accidentals = new WeakMap();
const accidentalSpace = e => accidentals.get(e) ? .7 : 0;
const shiftLeft = e => accidentals.get(e) ? 16 : 0;
// 音名の字が長い音（ファ♯・シ♭など）は、隣の音名とくっつかないよう少し幅を足す。
const labelSpace = e => e.rest ? 0 : .21 * Math.max(0, pitchLabel(e.pitch).length - 1);
// 反復の始まりの小節は、最初の音の前に点の分の幅をあける（装飾音が無くなって符尾に重なったため）。
const afterRepeatDots = new Set();
const eventWeight = e => (e.grace ? 1.05 : 1 + .6 * e.beats) + (isShift(e) ? .55 : 0) + accidentalSpace(e) + labelSpace(e) + (afterRepeatDots.has(e) ? .6 : 0);

const r2 = v => {
  if (!Number.isFinite(v)) throw new Error('座標が数になりません: ' + v);
  const n = Math.round(v * 100) / 100;
  return n === 0 ? 0 : n;
};
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const line = (a, b, c, d, attrs = '') => `<line x1="${r2(a)}" y1="${r2(b)}" x2="${r2(c)}" y2="${r2(d)}" ${attrs}/>`;
const text = (x, y, t, attrs = '') => `<text x="${r2(x)}" y="${r2(y)}" ${attrs}>${esc(t)}</text>`;
const flatGlyph = (x, y, s = 1) =>
  `<path d="M${r2(x)} ${r2(y - 20 * s)}v${r2(27 * s)} Q${r2(x + 15 * s)} ${r2(y - 5 * s)} ${r2(x)} ${r2(y + 2 * s)}" fill="none" stroke="currentColor" stroke-width="1.9"/>`;

function restGlyph(x, y, beats) {
  if (beats >= 2) return `<rect x="${r2(x - 10)}" y="${r2(y + 13)}" width="20" height="6" fill="currentColor"/>`;
  const dot = beats === 1.5 || beats === .75 ? `<circle class="rest-dot" cx="${r2(x + 15)}" cy="${r2(y - 5)}" r="2.1" fill="currentColor"/>` : '';
  if (beats >= 1) return `<path d="M${r2(x - 4)} ${r2(y - 34)}l10 14 -11 13 10 12q-15 -6 -10 8q-13 -13 1 -20l-6 -9 8 -9z" fill="currentColor"/>${dot}`;
  return `<circle cx="${r2(x - 5)}" cy="${r2(y - 16)}" r="5" fill="currentColor"/><path d="M${r2(x - 4)} ${r2(y + 13)}q8 5 12 -10l-9 37" fill="none" stroke="currentColor" stroke-width="2"/>${beats <= .25 ? `<circle cx="${r2(x - 7)}" cy="${r2(y - 6)}" r="4" fill="currentColor"/><path d="M${r2(x - 6)} ${r2(y - 3)}q8 5 11 -8" fill="none" stroke="currentColor" stroke-width="2"/>` : ''}${dot}`;
}

// 調号の既定の音（D／Dm）と、小節ごとに戻す臨時記号の状態。
function accidental(pitch, key, state) {
  const letter = pitch[0] + pitch.at(-1);
  const alt = pitch.includes('#') ? '#' : pitch.includes('b') ? 'b' : 'natural';
  const def = key === 'D' && ['F', 'C'].includes(pitch[0]) ? '#' : key === 'Dm' && pitch[0] === 'B' ? 'b' : 'natural';
  const prev = state[letter] ?? def;
  state[letter] = alt;
  return prev !== alt ? alt : null;
}

const measureWeight = m => {
  let w = 0;
  for (const e of m.events) if (!e.grace) w += eventWeight(e);
  return w;
};

// 幅から段の分け方を決める。小節の途中では切らない。調が変わる所は段を改める。
// 段の数は詰めて入れた時と同じにし、その数の中で各段の量がそろうように分ける
// （最後の段に1小節だけ残って横に間延びしないように。本人 2026-11-05「広すぎて逆に見にくい」）。
function beamGroupsFor(cells) {
  const groups = [];
  let group = [];
  for (const c of cells) {
    const e = c.e;
    if (e.grace || (!e.rest && e.beats < 1)) {
      const prev = group.at(-1);
      if (prev && (e.grace !== prev.e.grace || Math.floor(c.beat + 0.00001) !== Math.floor(prev.beat + 0.00001))) {
        groups.push(group);
        group = [];
      }
      group.push(c);
    } else {
      if (group.length) groups.push(group);
      group = [];
    }
  }
  if (group.length) groups.push(group);
  return groups;
}

function beamInfoFor(groups, staffTop) {
  const info = new Map();
  for (const group of groups) {
    const grace = group[0].e.grace;
    const down = !grace && group.reduce((s, c) => s + c.y, 0) / group.length < staffTop + 24;
    const sign = down ? 1 : -1;
    const minLen = group.length === 1 ? 42 : group.some(c => c.e.beats <= .25) ? 39 : 36;
    const first = group[0].y, last = group.at(-1).y;
    const changes = group.slice(1).map((c,i)=>Math.sign(c.y-group[i].y)).filter(Boolean);
    const extremum = changes.some((d,i)=>i>0&&d!==changes[i-1]);
    const rise = extremum ? 0 : Math.max(-12, Math.min(12, (last-first)/2));
    // 符幹の x は群内で同じだけずれるため、音の x の差で正確に補間できる。
    const span = group.at(-1).x-group[0].x;
    const offsets = group.map(c => span ? rise*(c.x-group[0].x)/span : 0);
    let base = down ? Math.max(...group.map((c,i)=>Math.max(c.y+minLen,staffTop+24)-offsets[i])) : Math.min(...group.map((c,i)=>Math.min(c.y-minLen,staffTop+24)-offsets[i]));
    if (group.length > 1) {
      const ends = [0, offsets.at(-1)];
      const beamOffsets = group.some(c => c.e.beats <= .25) ? [0, down ? -9 : 9] : [0];
      // 桁をまたぐ線は許す（本物の楽譜でも五線の中の桁は縁を線にぴったり重ねる）。両端で桁の縁が線から0.3〜2pxだけずれて細い白い筋ができる位置だけを避け、外へ1pxずつ探す。
      const touches = b => ends.some(end => beamOffsets.some(off => [-3,3].some(edge =>
        Array.from({length:5},(_,i)=>staffTop+i*SPACE).some(y=>{const g=Math.abs(b+end+off+edge-y);return g>.3&&g<2;}))));
      for (let d=0; d<=12; d++) { if (!touches(base+sign*d)) { base += sign*d; break; } }
    }
    group.forEach((c,i)=>info.set(c, {down, beamY:base+offsets[i], group}));
  }
  return info;
}

export function renderSystem(measures, cfg = {}) {
  cfg = {width: 740, activeId: null, showLabels: true, rangeStart: 1, rangeEnd: measures.at(-1).number, barNumbers: false, fingerScale: 1, labelSize: 10, noteSpacing: 34, nextTie: false, final: false, ...cfg};
  for (const m of measures) { const state = {}; for (const e of m.events) if (!e.rest) accidentals.set(e, accidental(e.pitch, m.key, state)); }
  const {width, activeId, showLabels, rangeStart, rangeEnd, barNumbers, fingerScale, labelSize} = cfg;
  const first = measures[0];
  const last = measures.at(-1);
  const hasTime = first.number === 1;
  const headW = HEAD + (hasTime ? TIME_W : 0);
  const x0 = headW + LEAD;
  // ---- 横の割り付け（音価と臨時記号の手前の幅を含む） ----
  const weights = measures.map(measureWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  // 音の少ない段は横いっぱいに引き伸ばさず、詰めた幅の1.5倍までにして左に寄せる。
  let rightX = Math.min(width - RIGHT_PAD, x0 + totalWeight * cfg.noteSpacing * 1.5);
  const musicW = Math.max(60, rightX - x0);
  const unit = musicW / totalWeight;

  const bounds = [];
  let cursor = 0;
  for (const m of measures) {
    const mx0 = x0 + cursor * unit;
    const cells = [];
    let localBeat = 0;
    for (const e of m.events) {
      if (e.grace) continue; // 装飾音は描かない・鳴らさない（本人 2026-11-05「装飾音いらない」）
      const w = eventWeight(e);
      cells.push({e, x: x0 + (cursor + (w + accidentalSpace(e) + (afterRepeatDots.has(e) ? .6 : 0)) / 2) * unit, w: w * unit, beat: localBeat, measure: m.number});
      cursor += w;
      localBeat += e.beats;
    }
    bounds.push({m, x0: mx0, x1: x0 + cursor * unit, cells});
  }

  // ---- 縦の位置 ----
  // まず五線の上を0として、描く物すべての外端を求める。
  // 曲線は制御点まで含む安全側の範囲、符尾はSMuFLの外端まで含める。
  const flatCells = bounds.flatMap(b => b.cells);
  const firstStopped = flatCells.find(c => !c.e.rest && c.e.finger !== 0);
  let top, bottom, allInfo, minimum, fits;
  // 桁で変わる注記の実寸を横配置へ戻し、確定した x で桁を計算する。
  // 収束した配置だけを書き出す（打切りでずれた符幹を描かない）。
  for (let pass=0; ; pass++) {
    top = 0; bottom = 4 * SPACE;
    const include = (a, b = a) => { top = Math.min(top, a); bottom = Math.max(bottom, b); };
    allInfo = new Map();
    for (const b of bounds) {
      for (const c of b.cells) if (!c.e.rest) c.y = 4 * SPACE - (diatonic(c.e.pitch) - REF) * HALF;
      b.groups = beamGroupsFor(b.cells);
      b.info = beamInfoFor(b.groups, 0);
      for (const [c, info] of b.info) allInfo.set(c, info);
    }

    for (const b of bounds) {
      for (const c of b.cells) {
        const e = c.e;
        if (e.rest) { include(-10, 55); continue; }
        const info = allInfo.get(c);
        const down = info ? info.down : c.y < 24;
        const stemY = info ? info.beamY : down ? Math.max(c.y + 42, 24) : Math.min(c.y - 42, 24);
        include(c.y - 9, c.y + 9); // 符頭と加線（線幅込み）
        include(Math.min(c.y, stemY) - 3, Math.max(c.y, stemY) + 3);
        if (info?.group.length === 1) {
          const scale = e.grace ? 8.4 : 12;
          include(stemY - (down ? 3.13 * scale : .1 * scale), stemY + (down ? .2 * scale : 3.21 * scale));
        }
        if (e.harmonic) include(c.y - 31); // ○の文字の上端
        if (e.tie) {
          const previous = flatCells.slice(0, flatCells.indexOf(c)).reverse().find(p => !p.e.rest);
          include(Math.max(previous?.y ?? c.y, c.y) + 31);
        }
      }
      for (const [a, z] of b.m.slurs || []) {
        const p = b.cells.find(c => c.e.eventIndex === a);
        const q = b.cells.find(c => c.e.eventIndex === z);
        if (p && q && !p.e.rest && !q.e.rest)
          include(Math.min(p.y - 17, q.y - 17) - 23);
      }
      const graces = b.cells.filter(c => c.e.grace && !c.e.rest);
      if (graces.length) include(Math.max(...graces.map(c => c.y)) + 30);
      const f = b.cells.find(c => c.e.eventIndex === b.m.fermataEvent);
      if (f) {
        // 休符に付くフェルマータも元データどおり描く。
        f.fermataY = Math.min((f.e.rest ? 12 : f.y) - 24, -22);
        include(f.fermataY - 23);
      }
    }
    if (cfg.nextTie) {
      const n = [...flatCells].reverse().find(c => !c.e.rest);
      if (n) include(n.y + 31);
    }

    for (const c of flatCells) if (!c.e.rest) {
      const mk=markFor(c.e)||{};
      c.fingerSize=(c.e.grace?14:20)*fingerScale;
      // 自分の音符だけで高さを決める。隣の音や札による押し上げはしない。
      const info = allInfo.get(c), down = info ? info.down : c.y < 24;
      const stemY = info ? info.beamY : down ? Math.max(c.y + 42, 24) : Math.min(c.y - 42, 24);
      c.fingerBottom = Math.min(c.y - 11,
        accidentals.get(c.e) ? c.y - (accidentals.get(c.e) === 'b' ? 21 : 18) : Infinity,
        down ? Infinity : stemY - 6,
        c.e.harmonic ? c.y - 33 : Infinity);
      c.fingerY=c.fingerBottom;
      c.annotationTop=c.fingerY-c.fingerSize*.9;
      c.techniqueY=c.annotationTop-5;
      if(c.e.harmonic||c.e.finger===0) c.annotationTop=c.techniqueY-12;
      c.badgeTop=c.annotationTop-5-(isShift(c.e)?BADGE_HEIGHT:19);
      if(isShift(c.e)||c===firstStopped) c.annotationTop=c.badgeTop;
      include(c.annotationTop);
    }
    // 文字と楽譜の実寸から、縦に重なる物どうしの横の必要間隔を足す。
    // 小節線の両側にも実寸を確保する。幅が足りない段は呼出側で2小節にする。
    const ctx = document.createElement('canvas').getContext('2d');
    const rect = (l, r, t, b) => ({l,r,t,b});
    const textBox = (x, y, value, size, weight=600, family="'Hiragino Sans',sans-serif") => {
      ctx.font = `${weight} ${size}px ${family}`;
      const m = ctx.measureText(value);
      return rect(x-m.width/2-m.actualBoundingBoxLeft,
        x-m.width/2+m.actualBoundingBoxRight,
        y-m.actualBoundingBoxAscent, y+m.actualBoundingBoxDescent);
    };
    for (const c of flatCells) {
      c.boxes = [];
      const add = (...a) => c.boxes.push(rect(...a));
      if (c.e.rest) { add(-13,18,-10,55); continue; }
      const e=c.e, mk=markFor(e)||{}, info=allInfo.get(c);
      const down=info ? info.down : c.y<24;
      const sy=info ? info.beamY : down?Math.max(c.y+42,24):Math.min(c.y-42,24), sx=down?-7.08:7.08;
      add(-10,10,c.y-8,c.y+8);
      add(sx-1,sx+1,Math.min(c.y,sy)-3,Math.max(c.y,sy)+3);
      if(info?.group.length===1) add(sx-1,sx+15,sy-(down?38:2),sy+(down?3:39));
      if(accidentals.get(e)) add(-25,-12,c.y-18,c.y+15);
      for(let ly=-SPACE;ly>=c.y-1;ly-=SPACE) add(-15,15,ly-1,ly+1);
      for(let ly=5*SPACE;ly<=c.y+1;ly+=SPACE) add(-15,15,ly-1,ly+1);
      if(e.beats===.75||e.beats===1.5) add(10,16,c.y-6,c.y);
      if(e.harmonic) c.boxes.push(textBox(0,c.y-16,'○',13,400));
      const hidden=(e.tie && !(measures[0].number===rangeStart && e.eventIndex===0));
      if(!hidden) {
        c.boxes.push(textBox(0,c.fingerY,String(e.finger),c.fingerSize,750,'Arial,sans-serif'));
        if(mk.tilt) c.boxes.push(textBox(c.fingerSize*.3+5,c.fingerY-c.fingerSize*.55,mk.tilt,9,700));
        const technique=e.harmonic?'◇':e.finger===0?'開放':'';
        if(technique) c.boxes.push(textBox(0,c.techniqueY,technique,10));
        // 音名は同じ共通ベースラインに並ぶ。縦位置は段の下端決定後に移す。
        if(showLabels!==false) c.boxes.push(textBox(0,10000,pitchLabel(e.pitch),labelSize,400));
      }
      if(isShift(e)||c===firstStopped) {
        const shift=isShift(e), left=shift?shiftLeft(e):0;
        add(shift?-19-left:-15,shift?19:15,c.badgeTop,c.badgeTop+(shift?BADGE_HEIGHT:19));
        if(shift) add(-16.5-left,-13.5-left,c.badgeTop+BADGE_HEIGHT,56);
      }
      c.shiftLineTop = c.badgeTop + BADGE_HEIGHT;
    }
    const gap=2; // 実寸の外端どうしに残す最小の横余白
    for(const b of bounds) {
      for(let i=0;i<b.cells.length;i++) {
        const c=b.cells[i];
        c.localX = 4 - Math.min(...c.boxes.map(a=>a.l));
        for(const p of b.cells.slice(0,i)) {
          let distance=0;
          for(const a of p.boxes) for(const z of c.boxes)
            if(a.t < z.b+1 && z.t < a.b+1) distance=Math.max(distance,a.r-z.l+gap);
          c.localX=Math.max(c.localX,p.localX+distance);
        }
      }
      b.minimum=Math.max(...b.cells.flatMap(c=>c.boxes.map(a=>c.localX+a.r)))+4;
    }
    minimum=bounds.reduce((n,b)=>n+b.minimum,0);
    const available=width-RIGHT_PAD-(headW-6);
    fits=minimum<=available+.01;
    // 足りない時も圧縮しない。呼出側が fits を見て曲全体を2小節ずつへ組み直す。
    const used=Math.max(minimum,Math.min(available,totalWeight*cfg.noteSpacing*1.5));
    let bx=headW-6;
    for(const b of bounds) {
      b.x0=bx;
      const extra=(used-minimum)*measureWeight(b.m)/totalWeight;
      const span=b.minimum+extra;
      for(let i=0;i<b.cells.length;i++) {
        const c=b.cells[i];
        c.x=bx+c.localX+extra*(i+.5)/b.cells.length;
        c.w=span/b.cells.length;
      }
      bx+=span; b.x1=bx;
    }
    rightX=bx;
    const finalInfo = new Map(bounds.flatMap(b => [...beamInfoFor(b.groups,0)]));
    if ([...allInfo].every(([c,info])=>Math.abs(info.beamY-finalInfo.get(c).beamY)<.001)) break;
    if (pass>=31) throw new Error('連桁の横配置が収束しません');
  }
  const barY = 15;
  const staffTop = (barNumbers ? 26 : 5) - top;
  const staffBottom = staffTop + 4 * SPACE;
  for (const c of flatCells) if (!c.e.rest) c.y += staffTop;
  for (const c of flatCells) if (!c.e.rest)
    for (const key of ['fingerBottom','fingerY','annotationTop','techniqueY','badgeTop','shiftLineTop']) c[key]+=staffTop;
  const translated = new Set();
  for (const info of allInfo.values()) if (!translated.has(info)) {
    info.beamY += staffTop;
    translated.add(info);
  }
  for (const b of bounds) for (const c of b.cells) if (c.fermataY !== undefined) c.fermataY += staffTop;
  const pitchY = staffTop + bottom + MUSIC_GAP + labelSize * 1.2;
  const labelOn = showLabels !== false;
  // 弦の名前は書かない（指の数字の色で分かる。本人 2026-11-05）。
  const height = pitchY + labelSize*.3 + 3;

  // ---- 書き出し ----
  let out = `<svg class="system" data-fits="${fits}" data-min-width="${r2(minimum)}" viewBox="0 0 ${width} ${r2(height)}" role="group" aria-label="第${first.number}〜${last.number}小節" font-family="${FONT}" preserveAspectRatio="xMidYMin meet">`;

  // 移動する音の黄色い帯は、現在音の強調より下に置く。
  out += '<g class="shift-bands">';
  for (const c of flatCells) if (isShift(c.e)) {
    const left = shiftLeft(c.e);
    out += `<rect class="shift-band" data-shift-band="${esc(c.e.id)}" x="${r2(c.x - 20 - left)}" y="${r2(c.badgeTop)}" width="${40 + left}" height="${r2(staffBottom + 8 - c.badgeTop)}" rx="8" fill="#fff1b8"/>`;
  }
  out += '</g>';

  // 再生中の音の背景（薄い弦の色）
  out += '<g class="highlight-layer">';
  for (const b of bounds)
    for (const c of b.cells) {
      if (c.e.rest) continue;
      const id = c.e.id ?? c.e.targetId;
      const on = activeId !== null && activeId !== undefined && activeId === id;
      // 移動音は左右に黄色を残し、現在音の弦の色と同時に読める幅にする。
      const highlightW = isShift(c.e) ? Math.min(26, c.w * .7) : c.w * .9;
      out += `<rect data-hl="${esc(id)}" x="${r2(c.x - highlightW / 2)}" y="6" width="${r2(highlightW)}" height="${r2(pitchY + 2 - 6)}" rx="10" fill="${STRINGS[c.e.string].pale}" fill-opacity=".72" opacity="${on ? 1 : 0}"/>`;
    }
  out += '</g>';

  // 五線
  out += `<g class="staff-lines" stroke="${STAFF}" stroke-width="1">`;
  for (let i = 0; i < 5; i++) out += line(STAFF_LEFT, staffTop + i * SPACE, rightX, staffTop + i * SPACE);
  out += '</g>';

  // 段の頭: ト音記号・調号・（第1小節なら）拍子
  out += `<path class="clef" d="${CLEF_PATH}" transform="translate(4 ${r2(staffBottom - 12)}) scale(12)" fill="${INK}"/>`;
  if (first.key === 'Dm') {
    out += `<g color="${INK}" class="key-signature">${flatGlyph(38, staffTop + 24)}</g>`;
  } else {
    out += `<g class="key-signature"><path d="${SHARP_PATH}" transform="translate(36 ${r2(staffTop)}) scale(10)" fill="${INK}"/><path d="${SHARP_PATH}" transform="translate(48 ${r2(staffTop + 18)}) scale(10)" fill="${INK}"/></g>`;
  }
  if (hasTime) {
    out += text(headW - 9, staffTop + 19, '2', `text-anchor="middle" font-size="18" font-family="Georgia,serif" fill="${INK}"`);
    out += text(headW - 9, staffTop + 41, '4', `text-anchor="middle" font-size="18" font-family="Georgia,serif" fill="${INK}"`);
  }

  // 小節線（段の頭の区切りと、各小節の境目、最後）
  out += line(headW - 6, staffTop, headW - 6, staffBottom, `stroke="${INK}" stroke-width="1.2"`);
  for (const b of bounds.slice(1)) out += line(b.x0, staffTop, b.x0, staffBottom, `class="measure-bar" stroke="${INK}" stroke-width="1.2"`);
  out += line(rightX, staffTop, rightX, staffBottom, `stroke="${INK}" stroke-width="${cfg.final ? 4 : 1.8}"`);
  if(cfg.final) out += line(rightX - 6, staffTop, rightX - 6, staffBottom, `stroke="${INK}" stroke-width="1.2"`);

  // 各小節の中身
  const ties = [];
  for (const b of bounds) {
    const m = b.m;
    const accState = {};
    let body = '';

    for (const c of b.cells) {
      const e = c.e;
      const x = c.x;
      if (e.rest) {
        body += `<g class="rest" color="${INK}">${restGlyph(x, staffTop + 25, e.beats)}</g>`;
        continue;
      }
      const s = STRINGS[e.string];
      const color = s.color;
      const size = e.grace ? 6 : 8.7;
      const info = allInfo.get(c);
      const down = info ? info.down : c.y < staffTop + 24;
      const stemX = x + (down ? -0.59 : 0.59) * SPACE;
      const stemY = info ? info.beamY : down ? Math.max(c.y + 42, staffTop + 24) : Math.min(c.y - 42, staffTop + 24);
      const id = e.id ?? e.targetId;
      const mk = markFor(e) || {};

      body += `<g class="score-note${activeId === id ? ' is-active' : ''}" data-note-id="${esc(id)}">`;
      body += `<rect x="${r2(x - c.w * 0.46)}" y="4" width="${r2(c.w * 0.92)}" height="${r2(height - 8)}" fill="transparent"/>`;

      // 黒札・太線は実際の移動だけ。段の開始位置は枠線だけの小札。
      if (isShift(e)) {
        const name = `${mk.shiftTo > mk.shiftFrom ? '↗' : '↘'}${POSITION_NAMES[mk.shiftTo]}`;
        body += `<g class="shift" data-note-id="${esc(id)}">`;
        // 臨時記号のある音は、縦線を記号より左へ出し、札もその分だけ左へ伸ばす（線が♯に重ならない）。
        const left = shiftLeft(e);
        const lineX = x - 15 - left;
        body += line(lineX, c.shiftLineTop, lineX, staffBottom+8, 'class="shift-line" stroke="#1f2a24" stroke-width="3"');
        body += `<rect class="shift-badge" x="${r2(x - 19 - left)}" y="${r2(c.badgeTop)}" width="${38 + left}" height="${BADGE_HEIGHT}" rx="5" fill="#1f2a24"/>`;
        body += text(x - left / 2, c.badgeTop + 16, name, 'class="position-label" text-anchor="middle" font-size="11.5" font-weight="800" fill="white"');
        body += '</g>';
      } else if (c === firstStopped) {
        body += `<g class="system-position" data-position="${e.position}"><rect x="${r2(x - 15)}" y="${r2(c.badgeTop)}" width="30" height="19" rx="4" fill="none" stroke="#1f2a24"/>`;
        body += text(x, c.badgeTop + 14, mk.position || POSITION_NAMES[e.position], 'class="position-label" text-anchor="middle" font-size="10.5" font-weight="600" fill="#1f2a24"');
        body += '</g>';
      }

      // 指の数字と、その右上の高め／低めの矢印
      // タイでつながった後ろの音は弾き直さないので、指の数字を繰り返さない。
      // ただし範囲の最初の音がタイの続きの時は、前の音が描かれず、ここから鳴らすので数字を出す。
      const tieHidden = (e.tie && !(m.number === rangeStart && e.eventIndex === 0));
      if (!tieHidden) body += text(x, c.fingerY, String(e.finger), `class="finger-label" data-expected-offset="${r2(c.y-c.fingerY)}" text-anchor="middle" font-family="Arial,sans-serif" font-size="${c.fingerSize}" font-weight="750" fill="${color}"`);
      if (mk.tilt && !tieHidden) body += text(x + c.fingerSize*.3 + 5, c.fingerY - c.fingerSize*.55, mk.tilt, `class="tilt-label" text-anchor="middle" font-size="9" font-weight="700" fill="${color}"`);
      // 開放弦と◇は音ごとに残す。通常音のポジション名は繰り返さない。
      const posText = e.harmonic ? '◇' : e.finger === 0 ? '開放' : '';
      if (posText && !tieHidden) body += text(x, c.techniqueY, posText, `class="technique-label" text-anchor="middle" font-size="10" font-weight="600" fill="${color}"`);

      // 加線
      for (let ly = staffTop - SPACE; ly >= c.y - 1; ly -= SPACE) body += line(x - 12, ly, x + 12, ly, `class="ledger" stroke="${LEDGER}" stroke-width="1.4"`);
      for (let ly = staffBottom + SPACE; ly <= c.y + 1; ly += SPACE) body += line(x - 12, ly, x + 12, ly, `class="ledger" stroke="${LEDGER}" stroke-width="1.4"`);

      // 臨時記号（小節ごとに状態を戻す）
      const acc = accidental(e.pitch, m.key, accState);
      if (acc === 'b') body += `<g class="accidental" data-note-x="${r2(x)}" color="${color}">${flatGlyph(x - 19, c.y, 0.8)}</g>`;
      else if (acc) body += `<path class="accidental" data-note-x="${r2(x)}" d="${acc === '#' ? SHARP_PATH : NATURAL_PATH}" transform="translate(${r2(x - 24)} ${r2(c.y)}) scale(${e.grace ? 8 : 10})" fill="${color}"/>`;

      // 音符・符尾
      body += `<path class="notehead" data-x="${r2(x)}" data-y="${r2(c.y)}" d="${e.beats >= 2 ? NOTEHEAD_HALF : NOTEHEAD_BLACK}" transform="translate(${r2(x - .59*SPACE)} ${r2(c.y)}) scale(${SPACE})" fill="${color}"/>`;
      body += line(stemX, c.y + (down ? 1 : -1)*.168*SPACE, stemX, stemY, `class="note-stem" stroke="${INK}" stroke-width="1.44"`);
      if (e.beats === 0.75 || e.beats === 1.5) body += `<circle cx="${r2(x + .89*SPACE)}" cy="${r2(c.y - (Math.round((c.y-staffTop)/HALF)%2===0 ? HALF : 0))}" r="2.1" fill="${INK}"/>`;
      if (e.harmonic) body += text(x, c.y - 16, '○', `class="harmonic-symbol" text-anchor="middle" font-size="13" fill="${color}"`);
      if (e.grace) body += line(stemX - 4, stemY + 12, stemX + 8, stemY + 3, `stroke="${color}" stroke-width="1.2"`);

      // 五線の下: 音名と弦の名
      if (labelOn && !tieHidden) body += text(x, pitchY, pitchLabel(e.pitch), `class="pitch-label" text-anchor="middle" font-size="${labelSize}" fill="#3d4a40"`);

      if (e.tie) ties.push(c);
      body += '</g>';
    }

    // 連桁と符尾
    for (const group of b.groups) {
      const info = b.info.get(group[0]);
      const sx = c => c.x + (info.down ? -7.08 : 7.08);
      body += '<g class="beam">';
      if (group.length > 1) {
        const polygon = (x1,y1,x2,y2) => `<polygon points="${r2(x1)},${r2(y1-3)} ${r2(x2)},${r2(y2-3)} ${r2(x2)},${r2(y2+3)} ${r2(x1)},${r2(y1+3)}" fill="${INK}"/>`;
        const yAt = c => b.info.get(c).beamY;
        body += polygon(sx(group[0]),yAt(group[0]),sx(group.at(-1)),yAt(group.at(-1)));
        for (let i=0;i<group.length;i++) {
          const c=group[i]; if(c.e.beats!==.25 && !c.e.grace) continue;
          const next=group[i+1], prev=group[i-1];
          if(prev && (prev.e.beats===.25 || prev.e.grace)) continue;
          let end=i; while(group[end+1] && (group[end+1].e.beats===.25 || group[end+1].e.grace)) end++;
          const off=info.down?-9:9;
          body+=polygon(sx(c),yAt(c)+off,end>i?sx(group[end]):sx(c)+(i===0?10:-10),end>i?yAt(group[end])+off:yAt(c)+off+(i===0?10:-10)*(yAt(group.at(-1))-yAt(group[0]))/(sx(group.at(-1))-sx(group[0])));
        }
      } else {
        const c = group[0];
        const kind = `flag${c.e.beats === 0.25 ? '16th' : '8th'}${info.down ? 'Down' : 'Up'}`;
        body += `<path class="note-flag" data-flag="${kind}" d="${FLAGS[kind]}" transform="translate(${r2(sx(c) - 1)} ${r2(info.beamY)}) scale(${c.e.grace ? 8.4 : 12})" fill="${INK}"/>`;
      }
      body += '</g>';
    }

    // スラーと装飾音のかけ方
    for (const [a, bb] of m.slurs || []) {
      const p = b.cells.find(c => c.e.eventIndex === a);
      const q = b.cells.find(c => c.e.eventIndex === bb);
      if (!p || !q || p.e.rest || q.e.rest) continue;
      const startX = p.x + (p.e.harmonic ? 14 : 0);
      const endX = q.x - (q.e.harmonic ? 14 : 0);
      const startY = p.y - 17;
      const endY = q.y - 17;
      const archY = Math.min(startY, endY) - 22;
      body += `<path class="slur" d="M${r2(startX)} ${r2(startY)}Q${r2((startX + endX) / 2)} ${r2(archY)} ${r2(endX)} ${r2(endY)}" fill="none" stroke="#526556" stroke-width="1.3"/>`;
    }
    const graces = b.cells.filter(c => c.e.grace && !c.e.rest);
    if (graces.length) {
      const end = b.cells[b.cells.indexOf(graces.at(-1)) + 1];
      if (end && !end.e.rest) {
        const gmax = Math.max(...graces.map(c => c.y));
        body += `<path class="grace-slur" d="M${r2(graces[0].x)} ${r2(gmax + 12)}Q${r2((graces[0].x + end.x) / 2)} ${r2(gmax + 29)} ${r2(end.x)} ${r2(end.y + 12)}" fill="none" stroke="#526556" stroke-width="1.2"/>`;
      }
    }

    // 反復記号の点
    if (m.repeatStart) {
      // 段の頭では、点を小節線のすぐ右に置く（音符から離す）。
      const dotX = (b === bounds[0] ? headW - 6 : b.x0) + 8;
      body += `<g class="repeat-dots"><circle cx="${r2(dotX)}" cy="${r2(staffTop + 18)}" r="2.4" fill="${INK}"/><circle cx="${r2(dotX)}" cy="${r2(staffTop + 30)}" r="2.4" fill="${INK}"/></g>`;
    }
    if (m.repeatEnd) {
      body += `<g class="repeat-dots"><circle cx="${r2(b.x1 - 8)}" cy="${r2(staffTop + 18)}" r="2.4" fill="${INK}"/><circle cx="${r2(b.x1 - 8)}" cy="${r2(staffTop + 30)}" r="2.4" fill="${INK}"/></g>`;
    }

    // フェルマータ
    if (m.fermataEvent !== null && m.fermataEvent !== undefined) {
      const c = b.cells.find(x => x.e.eventIndex === m.fermataEvent);
      if (c) {
        const fy = c.fermataY;
        body += `<g class="fermata" data-fermata-event="${m.fermataEvent}"><path d="M${r2(c.x - 13)} ${r2(fy)}Q${r2(c.x)} ${r2(fy - 22)} ${r2(c.x + 13)} ${r2(fy)}" fill="none" stroke="${INK}" stroke-width="2"/><circle cx="${r2(c.x)}" cy="${r2(fy - 3)}" r="2"/></g>`;
      }
    }

    out += body;
  }

  // タイ（小節をまたぐ物は段の境目で半分ずつ）
  for (const c of ties) {
    const i = flatCells.indexOf(c);
    let prev = null;
    for (let k = i - 1; k >= 0; k--) {
      if (!flatCells[k].e.rest) {
        prev = flatCells[k];
        break;
      }
    }
    const y = c.y;
    if (prev) {
      const a = prev;
      out += `<path class="tie" d="M${r2(a.x + 5)} ${r2(a.y + 13)}Q${r2((a.x + c.x) / 2)} ${r2(Math.max(a.y, y) + 30)} ${r2(c.x - 5)} ${r2(y + 13)}" fill="none" stroke="#526556" stroke-width="1.4"/>`;
    } else {
      out += `<path class="tie start" d="M${r2(headW - 2)} ${r2(y + 13)}Q${r2((headW + c.x) / 2)} ${r2(y + 26)} ${r2(c.x - 5)} ${r2(y + 13)}" fill="none" stroke="#526556" stroke-width="1.4"/>`;
    }
  }
  // 次の段の頭へ渡す半分のタイ
  if (cfg.nextTie) {
    {
      const lastNote = [...flatCells].reverse().find(c => !c.e.rest);
      if (lastNote) out += `<path class="tie end" d="M${r2(lastNote.x + 5)} ${r2(lastNote.y + 13)}Q${r2((lastNote.x + rightX) / 2)} ${r2(lastNote.y + 30)} ${r2(rightX - 2)} ${r2(lastNote.y + 13)}" fill="none" stroke="#526556" stroke-width="1.4"/>`;
    }
  }

  // 小節番号（タップでその小節を選ぶ）
  for (const b of bounds) {
    out += `<g class="bar-number" data-measure="${b.m.number}" data-x="${r2(b.x0)}"${barNumbers ? '' : ' visibility="hidden"'}><rect x="${r2(b.x0 - 36)}" y="${r2(barY - 13)}" width="20" height="17" fill="transparent"/><text x="${r2(b.x0 - 16)}" y="${r2(barY)}" text-anchor="end" font-size="9" font-weight="600" fill="${SOFT}">${b.m.number}</text></g>`;
  }

  return out + '</svg>';
}

