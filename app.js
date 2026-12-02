import {parseMeasures,frequencyFor,pitchLabel} from './score/score.mjs';
import {prepareMarks} from './score/marks.mjs';
import {renderSystem} from './score/system.mjs';
const $=s=>document.querySelector(s), data=await fetch('./etudes.json').then(r=>r.json()), etudes=data.chapters.flatMap(c=>c.etudes), byNo=new Map(etudes.map(e=>[e.no,e]));
const FX = {
  probabilities: [0.52, 0.30, 0.12, 0.05, 0.01], // ★1〜5の抽選確率
  thresholds: [0.25, 0.45, 0.65, 0.80], // 裂け目の色が上がる位置
  autoTrace: 900, lowAutoTrace: 350, lowFinish: 100, lowRise: 200, lowAdvance: 100, flipHalf: 225, finishAt: 0.88, // タップ時のなぞり時間と自動で裂ける位置
  finish: [0, 300, 300, 420, 600, 750], // 自動で裂け始めて束が出るまで
  hold: [0, 0, 0, 0, 200, 350], // 頂点で止まる時間
  charge: [0, 0, 0, 350, 800, 1400], // 裏面の溜め
  starDrop: [0, 0, 0, 0, 350, 450], // 大きな星を見せる時間
  hitStop: [0, 0, 0, 60, 120, 200], // めくれた瞬間にカードを止める時間
  shake: [0, 0, 0, 4, 9, 16], // 当たりの画面の揺れ
  confetti: [0, 0, 0, 0, 70, 160], // 紙吹雪の枚数
  colors: ['#9aa3ad', '#3fbf7f', '#3d8bff', '#f2b632', '#eabfff'],
  levelPulse: 250, beam: 350, stackRise: 450, stackAdvance: 200, starShake: 6, swipeDistance: 55, swipeSpeed: 0.35 // フリック成立の距離・速度
};
const kinds={shape:[1,'手の形'],shape16:[1,'手の形'],cross:[2,'弦をまたぐ'],edge:[2,'小節の境目'],join:[2,'つなぎ'],cell:[3,'4音の型'],rhythm:[3,'リズム'],entry:[3,'休みの後の入り'],shift:[4,'移動'],mix:[5,'まとめ']};
const groups=[{phrase:'全部入り',etudes:etudes.map(e=>e.no)},...data.map], colors=['#b6a1ca','#daaec0','#e7bd98','#d9c477','#9dbfaa','#96bbcf','#b2a7d3'];
const crestColors=['#db382e','#de750b','#08744c','#166bcc','#3739a1','#8533b3'];
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem('cz-'+k))??d}catch{return d}}, save=(k,v)=>{try{localStorage.setItem('cz-'+k,JSON.stringify(v))}catch{}};
const defaults={accuracy:'normal',sensitivity:'high',speed:'1'};
const storedSettings=read('settings',{}), normalizedSettings={...defaults,...storedSettings};
for(const [k,values] of Object.entries({accuracy:['loose','normal','strict'],sensitivity:['high','medium','low'],speed:['0.8','1']}))if(!values.includes(normalizedSettings[k]))normalizedSettings[k]=defaults[k];
let micRequest=null,micEpoch=0;
let previousBeats=0,heardChanged=false,pendingBow=false,confirmingBow=false,dipAt=-Infinity;let meterTrace=[];
let noteCents={},noteSamples=[],candidateSamples=[],pitchHist=[],awaySince=0,rawNext=[],dipAnalyser=null,lastDipCheck=0,playing=-1,playingSince=0,streakSince=0,pitchEma=null,lastSound=0;
let noteStates={}, rmsHistory=[], scoreKey='', activeNote='', confettiFrame=0, confettiEpoch=0, level=0, progress=0, forced=Number(new URLSearchParams(location.search).get('r'));
let selected=Math.min(24,read('selected',0)), records=read('records',{}), seen=read('seen',{}), settings=normalizedSettings, last=null, current=null, measures=[], notes=[], ctx, stream, analyser, source, raf, timer, generation=0, voices=[], phase='', index=0, matched=0, streak=0, streakTarget=-1, lastAccepted=null, sameSince=0, dipped=false, pointer=null, opening=false;
const reduced=matchMedia('(prefers-reduced-motion: reduce)'), delay=n=>new Promise(r=>setTimeout(r,reduced.matches?Math.min(n,40):n));
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const group=()=>groups[selected], star=e=>kinds[e.kind][0], passed=ids=>ids.filter(n=>records[n]?.passed).length;
function renderSelect(){let g=group();$('#tabs').innerHTML=groups.map((x,i)=>`<button class="tab ${i===selected?'active':''}" data-group="${i}">${esc(x.phrase)} ${x.etudes.length}曲<small>合格 ${passed(x.etudes)}／全${x.etudes.length}曲</small></button>`).join('');let p=g.phrase.match(/^(フレーズ\d+)\s*(.*)$/);$('#packName').innerHTML=p?`${esc(p[1])}<br>${esc(p[2])}`:`全部入り<br>${g.etudes.length}曲`;$('#pack').style.setProperty('--tint',colors[selected===0?0:1+Math.floor((selected-1)/4)]);$('#progress').innerHTML=`${esc(g.phrase)}のパック　合格 ${passed(g.etudes)}／${g.etudes.length}曲 <span class="bar"><i style="width:${passed(g.etudes)/g.etudes.length*100}%"></i></span>`;$('#odds').innerHTML='<span class="odds-label">難易度</span>'+Array.from({length:5},(_,i)=>`<span>★${i+1} ${Math.round(g.etudes.filter(n=>star(byNo.get(n))===i+1).length/g.etudes.length*100)}%</span>`).join('');$('#pack').classList.toggle('rainbow',selected===0);document.documentElement.style.setProperty('--crest',selected===0?'linear-gradient(135deg,#db382e 0%,#de750b 20%,#16834a 40%,#166bcc 60%,#3739a1 80%,#8533b3 100%)':crestColors[Math.floor((selected-1)/4)]);$('#floating').innerHTML=g.etudes.slice(0,3).map(n=>{let e=byNo.get(n),b=build(e);return `<div class="mini" style="--rarity:${FX.colors[star(e)-1]}"><b>${esc(e.title)}</b><div>${scoreHTML(b.ms.slice(0,1),e)}</div><small>難易度${'★'.repeat(star(e))}</small></div>`}).join('');document.querySelectorAll('#chips button').forEach(b=>{b.disabled=!g.etudes.some(n=>star(byNo.get(n))===+b.dataset.r);b.title=b.disabled?'この種類には含まれません':'次のパックの演出をためす'});requestAnimationFrame(()=>$('#tabs .active')?.scrollIntoView({block:'nearest',inline:'nearest'}));}
$('#tabs').onclick=e=>{let b=e.target.closest('[data-group]');if(!b||opening)return;selected=+b.dataset.group;progress=level=0;$('#pack').classList.remove('torn','sinking','tearing');$('#pack').style.setProperty('--progress',0);$('#app').classList.remove('intense');save('selected',selected);renderSelect();$('#tabs .active').scrollIntoView({block:'nearest',inline:'nearest'});};
function clearConfetti(){confettiEpoch++;cancelAnimationFrame(confettiFrame);let c=$('#confetti');c.getContext('2d').clearRect(0,0,c.width,c.height)}
function show(page){clearConfetti();$('#app').classList.remove('intense','shake');for(const id of ['select','reveal','practicePage'])$('#'+id).hidden=id!==page;window.scrollTo(0,0)}
function unlock(){try{ctx??=new (window.AudioContext||window.webkitAudioContext)();if(ctx.state!=='running'&&ctx.state!=='closed')ctx.resume().catch(()=>{});Sound.unlock(ctx)}catch{}}
document.addEventListener('pointerdown',unlock,{capture:true});
function beep(freq=660,dur=.1){Sound.beep(freq,dur)}
function confetti(n){if(reduced.matches||!n)return;clearConfetti();let epoch=confettiEpoch,c=$('#confetti'),g=c.getContext('2d');c.width=innerWidth*devicePixelRatio;c.height=innerHeight*devicePixelRatio;g.scale(devicePixelRatio,devicePixelRatio);let particles=Array.from({length:n},()=>({x:Math.random()*innerWidth,y:-Math.random()*innerHeight/2,v:2+Math.random()*5,dx:(Math.random()-.5)*4,c:FX.colors[Math.floor(Math.random()*5)]})),start=performance.now();function draw(t){if(epoch!==confettiEpoch)return;g.clearRect(0,0,innerWidth,innerHeight);particles.forEach(p=>{p.x+=p.dx;p.y+=p.v;g.fillStyle=p.c;g.fillRect(p.x,p.y,6,9)});if(t-start<2200)confettiFrame=requestAnimationFrame(draw);else g.clearRect(0,0,innerWidth,innerHeight)}confettiFrame=requestAnimationFrame(draw)}
function pick(){let base=group().etudes;if([3,4,5].includes(forced)){let filtered=base.filter(n=>star(byNo.get(n))===forced);if(!filtered.length){selected=0;renderSelect();filtered=etudes.filter(e=>star(e)===forced).map(e=>e.no)}base=filtered;forced=0;document.querySelectorAll('#chips button').forEach(b=>b.classList.remove('active'))}let pool=base.filter(n=>n!==last);if(!pool.length)pool=base;current=byNo.get(pool[Math.floor(Math.random()*pool.length)]);last=current.no;}
function haptic(ms){try{navigator.vibrate?.(ms)}catch{}}
function advance(p){progress=Math.max(0,Math.min(1,p));let pack=$('#pack');pack.style.setProperty('--progress',progress);let target=star(current)<=2?0:Math.min(star(current)-1,FX.thresholds.filter(t=>p>=t).length);while(level<target){level++;Sound.level(level);haptic(8);pack.classList.add('level-up');setTimeout(()=>pack.classList.remove('level-up'),FX.levelPulse)}pack.style.setProperty('--glow',FX.colors[level]);pack.style.setProperty('--rumble',`${progress*star(current)*.65}px`);pack.classList.toggle('tearing',p>0&&p<.88);$('#app').classList.toggle('intense',star(current)>=4&&p>.7);}
function flash(s=5){if(reduced.matches)return;const el=$('#flash');el.getAnimations().forEach(a=>a.cancel());const peak=[0,.35,.5,.7,.92,.96][s]||.9,dur=[0,170,210,280,400,460][s]||400;el.animate([{background:'#fff',opacity:peak},{background:'#fff',opacity:peak*.55,offset:.35},{background:'#fff',opacity:0}],{duration:dur,easing:'ease-out'})}

let openingEpoch=0, skipOpening=false, openingWake=null, lastPackBox=null, cutPointer=null, cutState=null, cutEvents=[], cutDownId=null, swallowClick=false;
const stageTimers=new Set(), stageDones=new Set();
const stageTime=ms=>ms*(reduced.matches?.35:1);
function stageLater(fn,ms,epoch){const id=setTimeout(()=>{stageTimers.delete(id);if(epoch===openingEpoch)fn()},stageTime(ms));stageTimers.add(id);}
function stageWait(ms,epoch,skippable=false){return new Promise(resolve=>{
 const done=()=>{clearTimeout(id);stageTimers.delete(id);stageDones.delete(done);if(openingWake===done)openingWake=null;resolve()};
 const id=setTimeout(done,stageTime(ms));stageTimers.add(id);stageDones.add(done);
 if(skippable)openingWake=done;
 if(epoch!==openingEpoch)done();
})}
function cancelOpening(){
 const wasOpening=opening;const stageNode=$('#openingStage');if(stageNode.hasPointerCapture?.(cutPointer?.id))stageNode.releasePointerCapture(cutPointer.id);cutPointer=null;cutState=null;cutDownId=null;swallowClick=false;openingEpoch++;opening=false;skipOpening=false;openingWake?.();openingWake=null;
 for(const id of stageTimers)clearTimeout(id);stageTimers.clear();for(const d of [...stageDones])d();Sound.stopAll();clearConfetti();
 const stage=$('#openingStage');stage.hidden=true;stage.className='';stage.querySelector('.stage-pack-slot').innerHTML='';
 for(const el of [stage,$('#reveal'),$('#card'),$('#flash')])el.getAnimations({subtree:true}).forEach(a=>a.cancel());
 $('#reveal').classList.remove('onstage');$('#card').classList.remove('r5-hit','r5-release','r5-finish');
 $('#cardActions').style.pointerEvents='';$('#cardActions').style.opacity='';$('#practice').disabled=false;$('#cardActions .again').disabled=false;
 if(wasOpening){show('select');renderSelect()}
}
function stageShake(s,amount,epoch){
 if(reduced.matches)return;
 const x=[0,0,0,3,9,16][s]*amount,y=[0,2,4,6,11,18][s]*amount,duration=[0,140,180,240,360,520][s]*amount;
 const el=amount===1?$('#reveal'):$('#openingStage .rarity-title');
 el.animate([{transform:`translate(${-x}px,${-y}px)`},{transform:`translate(${x}px,${y}px)`},{transform:`translate(${-x*.6}px,${-y*.6}px)`},{transform:'translate(0,0)'}],{duration,iterations:1});
}
async function autoOpen(){
 if(opening)return;
 unlock();pick();opening=true;skipOpening=false;
 const epoch=++openingEpoch,s=star(current),stage=$('#openingStage'),factor=reduced.matches?.35:1;
 const durations=[0,450,650,1100,1900,3000],holds=[0,0,0,0,220,360],titleTimes=[0,0,0,260,340,460],stops=[0,0,40,70,130,220],levels=[0,0,0,1,2,3];
 stage.hidden=false;stage.className='';stage.dataset.star=s;stage.style.setProperty('--rarity',FX.colors[s-1]);stage.style.setProperty('--motion',factor);
 const original=$('#pack'),box=original.getBoundingClientRect();
 if(box.width)lastPackBox={left:box.left,top:box.top,width:box.width,height:box.height};
 const origin=lastPackBox||{left:innerWidth/2-103,top:innerHeight/2-193.5,width:206,height:387};
 const clone=original.cloneNode(true);clone.removeAttribute('id');clone.querySelector('#tearTop')?.classList.add('stage-tear-top');clone.querySelector('#tearLine')?.remove();clone.querySelector('#tearGlow')?.remove();clone.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));clone.className='pack stage-pack'+(selected===0?' rainbow':'');
 const top=clone.querySelector('.stage-tear-top');const intact=top.cloneNode(true);top.classList.add('cut-flap');intact.classList.add('intact-flap');top.after(intact);
 const back=document.createElement('div');back.className='emerging-card card back';back.style.setProperty('--rarity',FX.colors[s-1]);back.innerHTML=`<div class="back-art">${emblem()}<b>チャルダッシュ</b><small>小さいエチュード</small></div>`;clone.prepend(back);
 const gap=document.createElement('div');gap.className='cut-gap';clone.insertBefore(gap,top);
 const mouth=document.createElement('div');mouth.className='mouth-light';clone.append(mouth);
 const slot=stage.querySelector('.stage-pack-slot');slot.innerHTML='';slot.append(clone);
 const dest=clone.getBoundingClientRect(),centerX=dest.left+dest.width/2,centerY=dest.top+dest.height/2;
 slot.style.setProperty('--start-x',`${origin.left+origin.width/2-centerX}px`);slot.style.setProperty('--start-y',`${origin.top+origin.height/2-centerY}px`);slot.style.setProperty('--start-scale',origin.width/clone.offsetWidth);
 clone.style.setProperty('--a','0.6px');stage.classList.add('enter');stage.tabIndex=0;stage.focus({preventScroll:true});
 const cut=document.createElement('div');cut.className='stage-cut';cut.innerHTML='<div class="cut-line"></div><div class="cut-tip"></div><div class="cut-guide"></div>';clone.append(cut);
 const leak=document.createElement('div');leak.className='cut-leak';clone.insertBefore(leak,clone.querySelector('.stage-tear-top'));
 const hint=document.createElement('div');hint.className='cut-hint';hint.textContent='上のふちを 指でなぞって あける';slot.append(hint);
 const count=levels[s], thresholds=[[],[],[],[.55],[.4,.75],[.3,.55,.8]][s],tearDuration=Math.min(200,durations[s]*.4);
 cutEvents=[];const state=cutState={progress:0,dir:0,touched:false,finished:false,level:0,lastLevel:0,events:cutEvents,distance:0,vibration:0,auto:null};
 function levelUp(step){
  const colorIndex=s-count-1+step;clone.style.setProperty('--glow',FX.colors[colorIndex]);clone.style.setProperty('--glow-size',`${step*6+4}px`);
  clone.classList.remove('pulse');void clone.offsetWidth;clone.classList.add('pulse');
  const ring=stage.querySelector('.ring');ring.style.setProperty('--rarity',FX.colors[colorIndex]);ring.animate([{opacity:1,transform:'translate(-50%,-50%) scale(.3)'},{opacity:0,transform:'translate(-50%,-50%) scale(1.5)'}],{duration:500*factor});
  if(step){Sound.level(step===count?4:step+1);state.events.push(performance.now());state.lastLevel=performance.now()}
  if(count&&step===count){if(s===5)clone.classList.add('rainbow-glow');if(s>=4){stage.classList.add('focused');Sound.swell()}}
 }
 function touch(){if(state.touched)return;state.touched=true;state.lastLevel=performance.now();stage.classList.add('cut-touched');levelUp(0)}
 function update(p){state.progress=Math.min(1,Math.max(state.progress,p));clone.style.setProperty('--cut-progress',state.progress);clone.style.setProperty('--a',`${.6+state.progress*(1+s*.9-.6)}px`);stage.dataset.progress=state.progress;while(state.progress-state.vibration>=.08){state.vibration+=.08;haptic(6)}}
 function sparks(){if(reduced.matches)return;for(let i=0;i<2;i++){if(cut.querySelectorAll('.cut-spark').length>=40)break;const el=document.createElement('i');el.className='cut-spark';el.style.left=`${(state.dir<0?1-state.progress:state.progress)*100}%`;cut.append(el);const dx=(Math.random()-.5)*55,dy=-20-Math.random()*20;el.animate([{transform:'translate(-50%,-50%) scale(1)',opacity:1},{transform:`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) scale(.3)`,opacity:0}],{duration:350,easing:'ease-out'}).onfinish=()=>el.remove()}}
 function animateCut(ms){if(state.auto||state.finished)return;touch();const from=state.progress,start=performance.now();state.auto={from,start,ms}}
 function finish(){if(state.finished)return;state.finished=true;state.auto=null;update(1);stage.classList.add('cut-complete');Sound.snip();if(cutPointer){try{stage.releasePointerCapture(cutPointer.id)}catch{}cutPointer=null}}
 stage.onpointerdown=e=>{if(state.finished||state.auto||cutPointer)return;const r=clone.getBoundingClientRect(),y=r.top+r.height*.085;if(e.clientX<r.left-30||e.clientX>r.right+30||Math.abs(e.clientY-y)>70)return;haptic(10);touch();cutDownId=e.pointerId;cutPointer={id:e.pointerId,x:e.clientX,start:e.clientX,time:performance.now(),speed:0};stage.setPointerCapture(e.pointerId);stage.classList.add('cut-active')};
 stage.onpointermove=e=>{if(!cutPointer||cutPointer.id!==e.pointerId)return;const now=performance.now(),dx=e.clientX-cutPointer.x,dt=Math.max(1,now-cutPointer.time);cutPointer.speed=dx/dt;cutPointer.x=e.clientX;cutPointer.time=now;if(!state.dir&&Math.abs(e.clientX-cutPointer.start)>=6){state.dir=Math.sign(e.clientX-cutPointer.start);state.justDirected=true;cut.classList.toggle('leftward',state.dir<0);stage.classList.toggle('leftward',state.dir<0)}if(state.dir){const d=Math.max(0,(state.justDirected?e.clientX-cutPointer.start:dx)*state.dir);state.justDirected=false;state.distance+=d;if(d>0){const box=cut.getBoundingClientRect(),pos=(state.dir>0?e.clientX-box.left:box.right-e.clientX)/box.width;update(Math.max(state.progress,Math.min(1,pos)))}while(state.distance>=10){Sound.cut(state.progress);sparks();state.distance-=10}if(state.progress>=.97)finish()}};
 function release(e){if(!cutPointer||cutPointer.id!==e.pointerId)return;cutPointer=null;stage.classList.remove('cut-active')}
 stage.onpointerup=e=>release(e);stage.onpointercancel=e=>release(e,true);
 stage.onkeydown=e=>{if(!state.finished&&(e.key==='Enter'||e.key===' ')){e.preventDefault();if(!state.dir)state.dir=1;animateCut(1200)}};
 while(epoch===openingEpoch){
  const now=performance.now();if(state.auto){const a=state.auto;update(a.from+(1-a.from)*Math.min(1,(now-a.start)/a.ms));if(now-a.start>=a.ms)finish()}
  if(state.level<count&&state.progress>=thresholds[state.level]&&now-state.lastLevel>=300){state.level++;levelUp(state.level)}
  if(state.finished&&state.level===count)break;
  await stageWait(16,epoch);
 }
 cutState=null;
 if(epoch!==openingEpoch)return;
 if(!skipOpening){
  stage.style.setProperty('--rise-ms',`${[0,500,600,800,1000,1200][s]}ms`);stage.classList.add('emerge');Sound.slide([0,500,600,800,1000,1200][s]*factor);
  await stageWait([0,500,600,800,1000,1200][s],epoch,true);
 }
 if(epoch!==openingEpoch)return;
 if(!skipOpening&&holds[s]){stage.classList.add('peak');Sound.stopAll();await stageWait(holds[s],epoch,true)}
 if(epoch!==openingEpoch)return;
 if(!skipOpening){stage.classList.remove('peak');stage.classList.add('tear');Sound.stopAll();Sound.tear();await stageWait(200,epoch,true)}
 if(epoch!==openingEpoch)return;
 clone.remove();stage.classList.remove('focused','peak');
 if(s>=3&&!skipOpening){
  stage.querySelector('.rarity-title').textContent='★'.repeat(s);stage.classList.add('title');Sound.slam(s);stageShake(s,.4,epoch);
  await stageWait(titleTimes[s],epoch,true);stage.classList.remove('title');
 }
 if(epoch!==openingEpoch)return;
 renderCard(false);show('reveal');if(s>=4&&!reduced.matches){stage.hidden=true;flash(s)}else{$('#reveal').classList.add('onstage');stage.classList.add('light');stageLater(()=>{stage.hidden=true;stage.classList.remove('light');$('#reveal').classList.remove('onstage')},200,epoch)}
 const actions=$('#cardActions');actions.hidden=false;actions.style.opacity=s>=3?'.4':'';actions.style.pointerEvents='none';$('#practice').disabled=true;$('#cardActions .again').disabled=true;
 const card=$('#card'),hold=reduced.matches?0:stops[s],scaleIn=Math.min([0,1,1.06,1.15,1.15,1.2][s],(innerWidth-16)/card.offsetWidth);
 card.dataset.star=s;card.style.setProperty('--motion',factor);card.style.setProperty('--entrance-scale',scaleIn);card.style.setProperty('--entrance-brightness',[0,1,1.4,1.9,1.9,2.4][s]);card.style.setProperty('--new-delay',`${stageTime(hold+380)}ms`);card.classList.add('r5-hit');
 Sound.hit(s);stageShake(s,1,epoch);if(s>1)haptic([0,0,[12],[18],[30,30,40],[60,40,60,40,140]][s]);if(s>=4&&!reduced.matches){stageLater(()=>confetti(s===4?80:160),hold,epoch)}
 
 await stageWait(hold,epoch);if(epoch!==openingEpoch)return;card.classList.add('r5-release');
 const lock=s>=3?titleTimes[s]+[0,0,0,500,800,1200][s]:120;
 await stageWait(lock,epoch);if(epoch!==openingEpoch)return;
 actions.style.pointerEvents='';actions.style.opacity='';$('#practice').disabled=false;$('#cardActions .again').disabled=false;opening=false;
 // Keep the one-shot sheen and NEW animations alive until they finish.
 stageLater(()=>{card.classList.remove('r5-hit','r5-release');card.classList.add('r5-finish')},Math.max(0,1900-hold-lock),epoch);
}
// The finger that just cut the pack must not also skip the payoff when it lifts.
// Only the click that comes from the cutting finger is swallowed; any new touch clears it.
window.addEventListener('pointerdown',()=>{swallowClick=false},true);
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,e=>{if(e.pointerId===cutDownId){cutDownId=null;swallowClick=type==='pointerup'}},true);
$('#openingStage').onclick=()=>{if(swallowClick){swallowClick=false;return}if(!cutState&&cutDownId===null){skipOpening=true;openingWake?.()}};
window.addEventListener('popstate',()=>{if(opening){cancelOpening();stop(true);show('select');renderSelect()}});
$('#open').onclick=()=>autoOpen();
$('#pack').onpointerdown=()=>autoOpen();
function tilt(x,y){let pack=$('#pack');pack.style.setProperty('--mx',`${x*100}%`);pack.style.setProperty('--my',`${y*100}%`);pack.style.setProperty('--tilt-x',`${(0.5-y)*12}deg`);pack.style.setProperty('--tilt-y',`${(x-.5)*12}deg`)}
window.addEventListener('deviceorientation',e=>{if(e.gamma!==null)tilt(Math.max(0,Math.min(1,.5+e.gamma/60)),Math.max(0,Math.min(1,.5+(e.beta-45)/90)))},{passive:true});
$('#chips').onclick=e=>{let b=e.target.closest('[data-r]');if(!b||opening)return;forced=+b.dataset.r;progress=level=0;$('#pack').style.setProperty('--progress',0);$('#pack').classList.remove('tearing','level-up');$('#app').classList.remove('intense');document.querySelectorAll('#chips button').forEach(x=>x.classList.toggle('active',x===b))};
function build(e){let ms=parseMeasures(e.measures,e.key);prepareMarks(ms);let timeline=[],t=0;for(const m of ms)for(const ev of m.events){if(ev.grace)continue;if(ev.rest){timeline.push({rest:true,beats:ev.beats,start:t});t+=ev.beats;continue}let midi=ev.harmonic?88:ev.midi;if(ev.tie&&timeline.length&& !timeline.at(-1).rest){timeline.at(-1).beats+=ev.beats;timeline.at(-1).ids.push(ev.id)}else timeline.push({midi,pitch:ev.harmonic?'E6':ev.pitch,beats:ev.beats,start:t,ids:[ev.id]});t+=ev.beats}return {ms,timeline,notes:timeline.filter(x=>!x.rest),beats:t}}
function renderFit(ms,cfg){let svg=renderSystem(ms,cfg);if(svg.includes('data-fits="false"')){let minimum=Number(svg.match(/data-min-width="([\d.]+)"/)[1]);svg=renderSystem(ms,{...cfg,width:Math.ceil(minimum+110)})}return svg.replace('xMidYMin meet','xMidYMid meet')}
function scoreHTML(ms,e,active){let out='';for(let i=0;i<ms.length;){let dense=m=>m.events.filter(n=>!n.rest&&n.beats<=.25).length>=8,end=Math.min(i+(dense(ms[i])||ms[i+1]&&dense(ms[i+1])?1:2),ms.length);out+=renderFit(ms.slice(i,end),{width:end-i===1?420:520,activeId:null,etudeNo:e.no,nextTie:!!ms[end]?.events[0]?.tie,final:end===ms.length,barNumbers:true});i=end}return out}
const emblem=()=>$('.emblem').outerHTML;
function renderCard(back=false){let s=star(current),card=$('#card');card.style.setProperty('--rarity',FX.colors[s-1]);card.className='card'+(back?' back':'');card.dataset.back=back?'1':'0';card.setAttribute('role','button');card.setAttribute('tabindex','0');card.setAttribute('aria-label',back?'カードをめくる':current.title+'を練習する');$('#cardActions').hidden=back;if(back){card.innerHTML=`<div class="back-art">${emblem()}<b>チャルダッシュ</b><small>小さいエチュード</small></div>`;return}let b=build(current),isNew=!seen[current.no];seen[current.no]=true;save('seen',seen);card.innerHTML=`<h2>${esc(current.title)}</h2><span class="tempo">${esc(current.tempo)}</span>${isNew?'<span class="new">NEW</span>':''}<span class="kind">${kinds[current.kind][1]}</span><div class="card-score">${b.ms.slice(0,2).map(m=>renderFit([m],{width:360,etudeNo:current.no})).join('')}</div><p class="hint">${esc(current.hint)}</p><div class="card-bottom"><span>No.${String(current.no).padStart(2,'0')}</span><span class="card-stars"><small>難易度</small>${'★'.repeat(s)}</span></div>`;$('#revealHint').textContent='';}
function screenHit(s){Sound.hit(s);haptic(20);if(reduced.matches)return;$('#app').style.setProperty('--hit-shake',`${FX.shake[s]}px`);$('#app').classList.add('shake');setTimeout(()=>$('#app').classList.remove('shake'),450);if(s>=4){flash();confetti(FX.confetti[s])}}
async function flipCard(){if(opening)return;if($('#card').dataset.back!=='1'){startPractice();return}opening=true;let card=$('#card'),s=star(current);card.classList.add('charging');card.dataset.charge='1';Sound.level(1);let timers=[],step=n=>{card.dataset.charge=n;Sound.level(n);haptic(12);card.style.setProperty('filter',`brightness(${1+n*.15})`)};if(s===4)timers.push(setTimeout(()=>step(2),FX.charge[s]*.5));if(s===5){timers.push(setTimeout(()=>step(2),FX.charge[s]*.33));timers.push(setTimeout(()=>step(3),FX.charge[s]*.66))}await delay(FX.charge[s]);timers.forEach(clearTimeout);card.classList.remove('charging');card.style.removeProperty('filter');if(s>=4){$('#app').classList.add('intense');$('#stars').innerHTML='<div><small>難易度</small>'+'★'.repeat(s)+'</div>';$('#stars').classList.add('show');await delay(FX.starDrop[s]);$('#stars').classList.remove('show');$('#app').classList.remove('intense')}Sound.flip();let half=reduced.matches?20:FX.flipHalf*.65;await card.animate([{transform:'rotateY(0)'},{transform:'rotateY(90deg)'}],{duration:half,fill:'forwards',easing:'ease-in'}).finished;card.getAnimations().forEach(a=>a.cancel());renderCard(false);$('#cardActions').hidden=true;let anim=card.animate([{transform:'rotateY(-90deg)'},{transform:'rotateY(0) scale(1.06)'}],{duration:half,fill:'forwards',easing:'ease-out'});await anim.finished;card.classList.add('hit-stop');screenHit(s);await delay(FX.hitStop[s]);anim.cancel();card.classList.remove('hit-stop');card.classList.add('hit-release');await delay(260);card.classList.remove('hit-release');$('#cardActions').hidden=false;opening=false;}
$('#card').onclick=flipCard;$('#card').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();flipCard()}};$('#practice').onclick=startPractice;
function stop(releaseMic=false){generation++;clearTimeout(timer);cancelAnimationFrame(raf);for(const v of voices){try{v.stop()}catch{}}voices=[];Sound.stopAll();if(releaseMic){micEpoch++;micRequest=null;if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}}if(source){source.disconnect();source=null}analyser=null;dipAnalyser=null;phase=''}
function stopped(){stop(!!micRequest);practiceControls();$('#status').textContent='止めました';resetPitch();renderScore();}
function leavePage(){cancelOpening();Sound.setActive(false);stop(true);if(!$('#practicePage').hidden){practiceControls();$('#status').textContent='止めました';resetPitch();renderScore()}}
document.addEventListener('visibilitychange',()=>{if(document.hidden)leavePage();else {Sound.setActive(true);unlock()}});
window.addEventListener('pagehide',leavePage);
window.addEventListener('pageshow',()=>{Sound.setActive(true);unlock()});
async function microphone(){if(stream?.getTracks().some(t=>t.readyState==='live'))return stream;if(!micRequest){let epoch=micEpoch;const request=navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:true}}).then(s=>{if(epoch!==micEpoch){s.getTracks().forEach(t=>t.stop());throw new DOMException('Cancelled','AbortError')}stream=s;return s}).finally(()=>{if(micRequest===request)micRequest=null});micRequest=request}return micRequest}
const audioDelay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function renderScore(active){
 let key=String(current.no);
 if(scoreKey!==key){
  $('#score').innerHTML=scoreHTML(measures,current);scoreKey=key;
  for(const note of $('#score').querySelectorAll('.score-note')){
   const head=note.querySelector(':scope > .notehead');if(!head)continue;
   const line=document.createElementNS('http://www.w3.org/2000/svg','line');line.classList.add('note-wait');
   line.setAttribute('x1',+head.dataset.x-11);line.setAttribute('x2',+head.dataset.x+11);line.setAttribute('y1',+head.dataset.y+15);line.setAttribute('y2',+head.dataset.y+15);line.setAttribute('visibility','hidden');note.append(line);
   const direction=document.createElementNS('http://www.w3.org/2000/svg','text');direction.classList.add('pitch-direction');// ▲▼は指の印（2↓など）と取り違えないよう、符頭の横でなく下の音名の右に付ける。
   const label=note.querySelector('.pitch-label');if(label){direction.setAttribute('x',+label.getAttribute('x')+label.textContent.length*5+1.5);direction.setAttribute('y',label.getAttribute('y'))}else{direction.setAttribute('x',+head.dataset.x+9);direction.setAttribute('y',+head.dataset.y-8)}note.append(direction);
  }
 }
 for(const note of $('#score').querySelectorAll('.score-note')){
  const id=note.dataset.noteId,state=noteStates[id];for(const grade of ['good','warn','bad','miss'])note.classList.toggle(grade,state===grade);
  const direction=note.querySelector('.pitch-direction');if(direction)direction.textContent=['warn','bad'].includes(state)?noteCents[id]>=0?'▲':'▼':'';
  note.querySelector('.note-wait')?.setAttribute('visibility',id===active?'visible':'hidden');
 }
 if(active&&active!==activeNote){let el=$('#score').querySelector(`.score-note[data-note-id="${active}"]`)?.closest('svg');if(el&&el!==$('#score').querySelector('.current-system')){for(let n of $('#score').querySelectorAll('.current-system'))n.classList.remove('current-system');el.classList.add('current-system');let r=el.getBoundingClientRect();if(r.top<90||r.bottom>innerHeight-100)el.scrollIntoView({block:'center',behavior:reduced.matches?'instant':'smooth'})}}activeNote=active;
}
function startPractice(){if(!current||opening)return;stop(true);noteStates={};noteCents={};playing=-1;scoreKey='';activeNote='';unlock();show('practicePage');let b=build(current);measures=b.ms;notes=b.notes;$('#title').textContent=current.title;$('#meta').textContent=`難易度${'★'.repeat(star(current))}　${current.tempo}`;$('#result').hidden=true;renderScore();playExample(150)}
function synth(midi,start,duration){let o=ctx.createOscillator(),f=ctx.createBiquadFilter(),g=ctx.createGain(),lfo=ctx.createOscillator(),lg=ctx.createGain();o.type='sawtooth';o.frequency.value=frequencyFor(midi);f.type='lowpass';f.frequency.value=2800;lfo.frequency.value=5;lg.gain.value=frequencyFor(midi)*.003;lfo.connect(lg).connect(o.frequency);g.gain.setValueAtTime(.0001,start);g.gain.linearRampToValueAtTime(.3,start+.03);g.gain.setValueAtTime(.3,Math.max(start+.03,start+duration-.06));g.gain.linearRampToValueAtTime(.0001,start+duration+.08);o.connect(f).connect(g).connect(ctx.destination);o.start(start);lfo.start(start);o.stop(start+duration+.09);lfo.stop(start+duration+.09);voices.push(o,lfo)}
function practiceControls(done=false){$('#end').hidden=done;$('#nextPack').className=done?'again primary':'again secondary';$('.controls').classList.toggle('finished',done)}
async function playExample(wait=0){practiceControls();stop();unlock();let gen=generation;phase='example';noteStates={};noteCents={};playing=-1;renderScore();$('#result').hidden=true;$('#status').textContent='見本を聞いています';resetPitch();if(wait){await audioDelay(wait);if(gen!==generation)return}let b=build(current),beat=60/(parseFloat(current.tempo.match(/\d+/)?.[0])||60)/Number(settings.speed),start=ctx.currentTime+.08;for(let n of b.timeline)if(!n.rest)synth(n.midi,start+n.start*beat,n.beats*beat);function highlight(){if(gen!==generation)return;let at=(ctx.currentTime-start)/beat,n=b.timeline.find(n=>at>=n.start&&at<n.start+n.beats);renderScore(n?.ids?.[0]);if(at<b.beats)raf=requestAnimationFrame(highlight);else timer=setTimeout(()=>{if(gen===generation)beginListen()},90)}highlight()}
function micMessage(err){if(!window.isSecureContext)return 'マイクには HTTPS または localhost が必要です。見本は聞けます。';if(!navigator.mediaDevices?.getUserMedia)return 'このブラウザはマイクに対応していません。見本は聞けます。';if(err?.name==='NotAllowedError')return 'マイクの使用が許可されていません。ブラウザの設定を確認してください。見本は聞けます。';return 'マイクを使えません。接続やブラウザの設定を確認してください。見本は聞けます。'}
async function beginListen(){practiceControls();$('#result').hidden=true;stop();unlock();let gen=generation;phase='request';noteStates={};noteCents={};noteSamples=[];candidateSamples=[];rawNext=[];pitchHist=[];awaySince=0;playing=-1;resetPitch();renderScore();$('#status').textContent='マイクを準備しています';try{await audioDelay(250);if(gen!==generation)return;beep(880,.07);await audioDelay(230);if(gen!==generation)return;if(!navigator.mediaDevices?.getUserMedia)throw Error('unsupported');let s=await microphone();if(gen!==generation)return;source=ctx.createMediaStreamSource(s);analyser=ctx.createAnalyser();analyser.fftSize=2048;const high=ctx.createBiquadFilter(),low=ctx.createBiquadFilter();high.type='highpass';high.frequency.value=160;low.type='lowpass';low.frequency.value=2400;source.connect(high).connect(low).connect(analyser);dipAnalyser=ctx.createAnalyser();dipAnalyser.fftSize=8192;low.connect(dipAnalyser);lastDipCheck=0;index=matched=streak=0;streakTarget=-1;noteStates={};noteCents={};noteSamples=[];playing=-1;pitchEma=null;lastSound=0;resetPitch();lastAccepted=null;dipped=false;heardChanged=false;previousBeats=0;pendingBow=confirmingBow=false;dipAt=-Infinity;rmsHistory=[];phase='listen';$('#result').hidden=true;$('#status').textContent='どうぞ';renderScore(notes[0]?.ids[0]);listen()}catch(e){if(gen===generation){phase='error';$('#status').textContent=micMessage(e)}}}
function yin(buf,sr){let rms=Math.sqrt(buf.reduce((s,x)=>s+x*x,0)/buf.length),floor={high:.002,medium:.006,low:.015}[settings.sensitivity];if(rms<floor)return {rms};let max=Math.min(1024,Math.floor(sr/150)),min=Math.floor(sr/1400),d=new Float32Array(max+1),offset=buf.length-1024-max;d[0]=1;for(let tau=1;tau<=max;tau++){let sum=0;for(let i=0;i<1024;i++){let v=buf[offset+i]-buf[offset+i+tau];sum+=v*v}d[tau]=sum}let running=0,best=-1;for(let t=1;t<=max;t++){running+=d[t];d[t]=running?d[t]*t/running:1}for(let t=min;t<max;t++){if(d[t]<.2){while(t+1<max&&d[t+1]<d[t])t++;best=t;break}}if(best<0){let minimum=1;for(let t=min;t<max;t++)if(d[t]<minimum){minimum=d[t];best=t}if(minimum>.35)return {rms}}if(d[best]>.35)return {rms};let a=d[best-1],b=d[best],c=d[best+1],adj=(a-c)/(2*(a-2*b+c)||1);return {rms,freq:sr/(best+adj),cmnd:b}}
function cents(freq,midi){return 1200*Math.log2(freq/frequencyFor(midi))}
function folded(c){return c-1200*Math.round(c/1200)}
function pitchLimits(){return {loose:[25,40],normal:[15,30],strict:[10,20]}[settings.accuracy]}
function pitchGrade(diff){const [good,warn]=pitchLimits();return Math.abs(diff)<=good?'good':Math.abs(diff)<=warn?'warn':'bad'}
function pitchWords(diff,grade=pitchGrade(diff)){return Math.abs(Math.abs(diff)-1200)<=50?'オクターブ違い':grade==='good'?'ぴったり':diff>0?'高い':'低い'}
function signed(diff){return `${diff>=0?'+':''}${diff}`}
function notePosition(n){const [bar,ordinal]=n.ids[0].split('-');return `${bar}小節目の${Number(ordinal)+1}つめ（${pitchLabel(n.pitch||midiPitch(n.midi))}）`}
function midiPitch(midi){return ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][(midi%12+12)%12]+Math.floor(midi/12-1)}
function pitchScale(){const [good,warn]=pitchLimits();$('#pitchGood').style.width=`${good*2}%`;$('#pitchWarn').style.width=`${warn*2}%`}
function resetPitch(){pitchEma=null;$('#heardLabel').textContent='音を待っています';$('#pitchDot').classList.add('quiet');pitchScale()}
function showPitch(freq,diff){pitchEma=pitchEma===null?diff:pitchEma*.6+diff*.4;const dot=$('#pitchDot');dot.style.left=`${50+Math.max(-50,Math.min(50,pitchEma))}%`;dot.className=`pitch-dot ${pitchGrade(pitchEma)}`;$('#heardLabel').textContent=`${pitchLabel(midiPitch(Math.round(69+12*Math.log2(freq/442))))}　${pitchWords(Math.abs(Math.abs(diff)-1200)<=50?diff:pitchEma)}`}
function evaluateNote(samples){
 if(!samples.length)return {grade:'miss',median:null};
 const first=samples[0].t,last=samples.at(-1).t,duration=last-first,peak=Math.max(...samples.map(s=>s.rms));
 const valid=samples.filter(s=>s.t>=first+Math.min(45,duration*.25)&&s.t<=last-Math.min(20,duration*.15)&&s.rms>=peak*.3&&s.cmnd<.2);
 // 確かなコマが2つ未満なら、出だしと終わりを捨てずに確かなコマだけで測る（画面のコマが少ない端末でも短い音を測れるように）。確かなコマが1つも無ければ測れない（取りこぼし扱い）。雑音のコマで◎にしない。
 let use=valid.length>=2?valid:samples.filter(s=>s.cmnd<.2);if(!use.length)return {grade:'miss',median:null};
 // オクターブはコマごとに数え、いちばん多いオクターブのコマだけで中央値を取る（上下の取り違えが打ち消し合って◎にならないように）。
 const octaves=new Map();for(const s of use){const k=Math.round(s.diff/1200);octaves.set(k,(octaves.get(k)||0)+1)}
 const k=[...octaves].sort((a,b)=>b[1]-a[1]||Math.abs(a[0])-Math.abs(b[0]))[0][0];use=use.filter(s=>Math.round(s.diff/1200)===k);
 const values=use.map(s=>s.diff).sort((a,b)=>a-b),mid=Math.floor(values.length/2),median=values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
 return {grade:k?'bad':pitchGrade(median),median:Math.round(median)};
}
function gradePlaying(){if(playing<0)return;const result=evaluateNote(noteSamples);for(const id of notes[playing].ids){noteStates[id]=result.grade;noteCents[id]=result.median}noteSamples=[]}
$('#score').onclick=e=>{if(phase||$('#result').hidden)return;const id=e.target.closest('.score-note')?.dataset.noteId,n=notes.find(n=>n.ids.includes(id));if(!n)return;const diff=noteCents[id];$('#heardLabel').textContent=`${notePosition(n)}：${diff===null||diff===undefined?'取りこぼし':`${signed(diff)}セント ${pitchWords(diff,noteStates[id])}`}`};
// 0.75倍で同音を先に合格した時、その直後の弓返しは合格済みの音の開始。
// 谷の直後の推定には前の音が残るため、先読みは解析窓1個分の回復を待つ。
// pendingBow / confirmingBow で一度だけ吸収し、次の音への追従に二重使用しない。
function listen(){
 if(phase!=='listen'||!analyser)return;
 const buf=new Float32Array(2048);analyser.getFloatTimeDomainData(buf);const {rms,freq,cmnd}=yin(buf,ctx.sampleRate),now=performance.now();
 if(window.__trace)meterTrace.push({t:now,index,matched,freq,rms,dipped,heardChanged,playing,cmnd});
 let dipLong=null;if(dipAnalyser){dipLong=new Float32Array(dipAnalyser.fftSize);dipAnalyser.getFloatTimeDomainData(dipLong)}
 let shortRms=0;for(let i=buf.length-256;i<buf.length;i++)shortRms+=buf[i]*buf[i];shortRms=Math.sqrt(shortRms/256);rmsHistory.push({t:now,rms:shortRms});rmsHistory=rmsHistory.filter(v=>now-v.t<=200);const peak=Math.max(...rmsHistory.map(v=>v.rms));
 // 弓返しの谷は、最新の5msだけでなくバッファ全体（約43ms）の中から探す（画面のコマが間引かれても谷を見逃さないように）。
 let minBlock=Infinity;for(let o=0;o+256<=buf.length;o+=256){let e=0;for(let i=o;i<o+256;i++)e+=buf[i]*buf[i];minBlock=Math.min(minBlock,Math.sqrt(e/256))}
 if(peak>.002&&minBlock<peak*.55&&now-sameSince>60){dipAt=now;if(pendingBow)confirmingBow=true;else dipped=true}
 // 画面のコマが大きく間引かれても弓返しの谷を見逃さないよう、約0.17秒ぶんの音を別に取り、前回見た所より新しい部分から谷を探す。
 if(dipAnalyser){const B=256,db=dipLong;const n=db.length,sr=ctx.sampleRate,blocks=[];
  for(let o=0;o+B<=n;o+=B){let e=0;for(let i=o;i<o+B;i++)e+=db[i]*db[i];blocks.push([now-(n-o-B)/sr*1000,Math.sqrt(e/B)])}
  for(let k=1;k<blocks.length;k++){const [t,r]=blocks[k];if(t<=sameSince+60||t<=lastDipCheck)continue;let pk=0;for(let m=Math.max(0,k-37);m<k;m++)pk=Math.max(pk,blocks[m][1]);if(pk>.002&&r<pk*.55){dipAt=t;dipped=true}}
  lastDipCheck=now}
 if(confirmingBow&&shortRms>=peak*.7){pendingBow=confirmingBow=false;dipped=false}
 if(freq){
  if(now-lastSound>200)pitchHist=[];
  lastSound=now;
  // 「別の音を聞いた」の判定は、直近0.17秒（ビブラート1周ぶん）の高さの中央値で行う。ビブラートの下振れを別の音と数えて、
  // 間の音を飛ばして同じ高さの次の音へ進まないように（本人 2026-12-02「近い音の時伸ばしてたら進みすぎる」）。
  // 画面のコマが少ない端末では、0.17秒ぶん取ってある音から、間の時刻の高さも測って中央値に足す（1コマの間が25msを超えた時だけ、多くて4つ）。
  if(dipLong&&pitchHist.length){const lastT=pitchHist.at(-1).t,sr=ctx.sampleRate;for(let k=1,t=lastT+16;t<now-8&&k<=4;t+=16,k++){const end=dipLong.length-Math.round((now-t)*sr/1000);if(end<2048)continue;const r=yin(dipLong.subarray(end-2048,end),sr);if(r.freq&&Math.abs(1200*Math.log2(r.freq/freq))<300)pitchHist.push({t,f:r.freq})}}
  pitchHist.push({t:now,f:freq});pitchHist=pitchHist.filter(p=>now-p.t<=170);
  const sorted=pitchHist.map(p=>p.f).sort((a,b)=>a-b),sf=sorted.length%2?sorted[sorted.length>>1]:(sorted[sorted.length/2-1]+sorted[sorted.length/2])/2;
  const heldDiff=playing>=0?cents(freq,notes[playing].midi):null,target=heldDiff!==null&&Math.abs(folded(heldDiff))<=45?notes[playing]:notes[index]||notes[playing];
  showPitch(freq,cents(freq,target.midi));
  const octaveMove=lastAccepted!==null&&notes[index]&&notes[index].midi!==lastAccepted&&Math.abs(folded((notes[index].midi-lastAccepted)*100))<=45;
  // 「別の音を聞いた」は、伸ばしている音から70セントより離れた高さが50ms続いた時だけ（ビブラートの下振れで、間の音を飛ばして同じ高さの次の音へ進まないように）。
  const away=lastAccepted!==null&&(Math.abs(folded(cents(sf,lastAccepted)))>70||(octaveMove&&Math.abs(cents(sf,notes[index].midi))<=45));
  if(away){if(!awaySince)awaySince=now;if(now-awaySince>=50){heardChanged=true;pendingBow=confirmingBow=false}}else awaySince=0;
  let targetIndex=-1;
  for(let j=index;j<Math.min(notes.length,index+2);j++){
   // 伸ばしている音の隣（全音以内）へ移る時は、60ms続いた時だけ（ビブラートの振れが隣の音の幅に一瞬入っても進まないように）。
   const neighbor=lastAccepted!==null&&notes[j].midi!==lastAccepted&&Math.abs(notes[j].midi-lastAccepted)<=2;
   if(Math.abs(folded(cents(freq,notes[j].midi)))>45)continue;
   // A written octave leap needs the new register: the old held note shares its pitch class.
   if(lastAccepted!==null&&notes[j].midi!==lastAccepted&&Math.abs(folded((notes[j].midi-lastAccepted)*100))<=45&&Math.abs(cents(freq,notes[j].midi))>45)continue;
   if(lastAccepted!==null&&Math.abs(folded(cents(frequencyFor(notes[j].midi),lastAccepted)))<=45){
    if(j>index&&!heardChanged&&(!dipped||shortRms<peak*.7||now-dipAt<2048/ctx.sampleRate*1000))continue;
    // 同じ高さの次の音へは、弾き直し（音量の谷か途切れ）があった時だけ進む。長く伸ばしただけでは進まない（ゆっくり練習しても先走らない）。
    if(!heardChanged&&(!dipped||shortRms<peak*.7))continue;
   }
   targetIndex=j;break;
  }
  // 1コマずつの高さで、もう次に待っている音（違う高さ）を弾いているコマは、前の音の採点に入れず次の音の採点用に取っておく（追いかけは0.17秒の中央値なので切り替わりが遅れるため）。
  const nextDiff=notes[index]?cents(freq,notes[index].midi):null,rawIsNext=playing>=0&&notes[index]&&notes[index].midi!==notes[playing].midi&&Math.abs(nextDiff)<=45;
  if(rawIsNext)rawNext.push({t:now,diff:nextDiff,rms,cmnd});else if(nextDiff===null||Math.abs(nextDiff)>100)rawNext=[];
  if(targetIndex>=0){
   if(targetIndex!==streakTarget){streakTarget=targetIndex;streakSince=now;candidateSamples=[]}
   {const d=cents(freq,notes[targetIndex].midi);if(lastAccepted===null||notes[targetIndex].midi===lastAccepted||Math.abs(d)<Math.abs(cents(freq,lastAccepted)))candidateSamples.push({t:now,diff:d,rms,cmnd})}
   // 今の音は40ms続けば弾き始めとする（短い音の出だしがこすれても間に合うように）。先へ飛べるのは次の1音だけで、その音の長さの0.75倍（100〜220ms）続いた時だけ（本人 2026-12-02「出来てないのに先にめっちゃ進んだりする」）。
   const neighborTarget=lastAccepted!==null&&notes[targetIndex].midi!==lastAccepted&&Math.abs(notes[targetIndex].midi-lastAccepted)<=2;
   const beatMs=60000/(parseFloat(String(current.tempo).match(/\d+/)?.[0])||60)/Number(settings.speed||1),skipMs=Math.min(220,Math.max(100,notes[targetIndex].beats*beatMs*.75));
   if(now-streakSince>=(targetIndex!==index?skipMs:neighborTarget?60:40)){
    const wasNext=targetIndex===index;gradePlaying();for(let k=index;k<targetIndex;k++)for(const id of notes[k].ids){noteStates[id]='miss';noteCents[id]=null}
    playing=targetIndex;playingSince=now;index=targetIndex+1;matched++;noteSamples=wasNext?[...rawNext.filter(r=>!candidateSamples.some(c=>c.t===r.t)),...candidateSamples].sort((a,b)=>a.t-b.t):candidateSamples;candidateSamples=[];rawNext=[];
    pendingBow=false;confirmingBow=false;lastAccepted=notes[targetIndex].midi;previousBeats=notes[targetIndex].beats;heardChanged=false;sameSince=now;dipped=false;streakTarget=-1;
    $('#status').textContent=`どうぞ　${index}／${notes.length}音`;renderScore(notes[index]?.ids[0]||notes[playing].ids[0]);
   }
  }else streakTarget=-1;
  // 弾いている音のコマは、ずれていても集める（最初だけ合ってその後ずれた音を◎にしない）。次に待っている音へ移ったコマと、200セントより離れたコマ（別の音・移る途中）は入れない。
  if(playing>=0&&targetIndex<0&&!rawIsNext){const diff=cents(freq,notes[playing].midi);if(Math.abs(folded(diff))<=200)noteSamples.push({t:now,diff,rms,cmnd})}
 }else{streakTarget=-1;awaySince=0;$('#pitchDot').classList.add('quiet')}
 // Keep the last note open through its sustain, then finalise on the release.
 if(index>=notes.length&&playing>=0&&now-lastSound>120){finishResult();return}
 raf=requestAnimationFrame(listen);
}
function finishResult(){
 if(!current)return;gradePlaying();playing=-1;practiceControls(true);
 for(let k=index;k<notes.length;k++)for(const id of notes[k].ids){noteStates[id]='miss';noteCents[id]=null}
 renderScore();stop();const grades=notes.map(n=>noteStates[n.ids[0]]),counts={good:0,warn:0,bad:0,miss:0};for(const g of grades)counts[g]++;
 const points=Math.round((counts.good*100+counts.warn*60)/notes.length),pass=points>=60,old=records[current.no]||{};
 records[current.no]={passed:!!old.passed||pass,best:Math.max(old.best||0,points)};save('records',records);$('#status').textContent=pass?'合格！':'おつかれさま';$('#pitchDot').classList.add('quiet');$('#result').hidden=false;
 const stable=notes.filter(n=>['good','warn'].includes(noteStates[n.ids[0]])),average=stable.length?Math.round(stable.reduce((sum,n)=>sum+noteCents[n.ids[0]],0)/stable.length):null;
 const trend=average===null?'音程を測れた音がありません':average>=8?`全体に少し高め（平均 ${signed(average)}セント）`:average<=-8?`全体に少し低め（平均 ${signed(average)}セント）`:'全体の高さはちょうど';
 const measured=notes.filter(n=>Number.isFinite(noteCents[n.ids[0]])),worst=measured.sort((a,b)=>Math.abs(noteCents[b.ids[0]])-Math.abs(noteCents[a.ids[0]]))[0],diff=worst?noteCents[worst.ids[0]]:null;
 const misses=notes.filter(n=>noteStates[n.ids[0]]==='miss'),first=misses[0]?.ids[0].split('-');
 $('#result').innerHTML=`<strong>${points}点</strong><p class="grade-counts"><span class="good">◎ ${counts.good}音</span>　<span class="warn">△ ${counts.warn}音</span>　<span class="bad">× ${counts.bad+counts.miss}音</span></p><div class="grade-bar" aria-label="音程の内訳">${['good','warn','bad','miss'].map(g=>`<i class="${g}" style="width:${counts[g]/notes.length*100}%"></i>`).join('')}</div><p>${trend}</p>${worst?(noteStates[worst.ids[0]]==='good'?`<p>測れた音はすべて ◎ の幅に入りました（いちばんずれた音でも ${signed(diff)}セント）</p>`:`<p>いちばんずれた音: ${notePosition(worst)}が ${signed(diff)}セント ${pitchWords(diff,noteStates[worst.ids[0]])}</p>`):''}${first?`<p>${first[0]}小節目の${Number(first[1])+1}つめ（取りこぼし 計${misses.length}音）</p>`:''}<p>${'★'.repeat(points>=90?3:points>=60?2:1)}　最高 ${records[current.no].best}点</p>`;
 if(pass){beep(880,.18);confetti(55)}$('#result').scrollIntoView({behavior:'smooth',block:'nearest'});
}
$('#end').onclick=()=>{if(phase==='listen')finishResult();else if(phase)stopped()};$('#example').onclick=()=>playExample();$('#retry').onclick=()=>{unlock();beginListen()};$('#back').onclick=()=>{cancelOpening();stop(true);progress=level=0;show('select');$('#pack').classList.remove('torn','sinking');$('#pack').style.setProperty('--progress',0);renderSelect()};document.querySelectorAll('.again').forEach(b=>b.onclick=()=>{if(opening)return;stop(true);autoOpen()});
$('#motionPermission').onclick=async()=>{try{let api=window.DeviceOrientationEvent;if(!api){$('#motionStatus').textContent='この端末は傾きに対応していません';return}if(typeof api.requestPermission==='function'){let result=await api.requestPermission();$('#motionStatus').textContent=result==='granted'?'傾きに合わせて光が動きます':'許可されませんでした。指でも光を動かせます'}else $('#motionStatus').textContent='対応する端末では傾きに合わせて光が動きます'}catch{$('#motionStatus').textContent='傾きを使えません。指でも光を動かせます'}};
$('#settingsOpen').onclick=()=>$('#settings').showModal();for(let k of ['accuracy','sensitivity','speed']){$('#'+k).value=settings[k];$('#'+k).onchange=e=>{settings[k]=e.target.value;save('settings',settings);if(k==='accuracy')resetPitch()}}
$('#progress').onclick=()=>{if(opening)return;$('#list').innerHTML=group().etudes.map(n=>{let e=byNo.get(n),r=records[n];return `<button type="button" data-no="${n}">No.${String(n).padStart(2,'0')}　${esc(e.title)}　難易度${'★'.repeat(star(e))}　${r?.passed?'合格':''} ${r?`${r.best}点`:''}</button>`}).join('');$('#catalog').showModal()};$('#list').onclick=e=>{let b=e.target.closest('[data-no]');if(!b||opening)return;current=byNo.get(+b.dataset.no);$('#catalog').close();startPractice()};
renderSelect();
window.__test={debug(){if(!analyser)return null;let b=new Float32Array(2048);analyser.getFloatTimeDomainData(b);return {...yin(b,ctx.sampleRate),rate:ctx.sampleRate,state:ctx.state}},build,scoreHTML,etudes,groups,byNo,FX,select(n){selected=n;renderSelect()},choose(n){current=byNo.get(n);renderCard(false);show('reveal')},startPractice,beginListen,finishResult,evaluateNote,pitchGrade,pitchWords,yin,get noteCents(){return noteCents},get trace(){return meterTrace},get noteStates(){return noteStates},get state(){return {phase,index,matched,total:notes.length,current:current?.no,opening,cutProgress:cutState?.progress,cutEvents:cutEvents,voices:voices.length,micLive:!!stream?.getTracks().some(t=>t.readyState==='live'),settings:{...settings}}}};

window.__test.evaluateNote=evaluateNote;
