export const STRINGS={G:{name:'G線',color:'#285dcc',pale:'#eaf0ff',midi:55,open:'G3'},D:{name:'D線',color:'#ba6613',pale:'#fff1df',midi:62,open:'D4'},A:{name:'A線',color:'#c63840',pale:'#ffebed',midi:69,open:'A4'},E:{name:'E線',color:'#217544',pale:'#e5f4e9',midi:76,open:'E5'}};
export const ROMAN=['開放','I','II','III','IV','V','VI','VII','VIII'];
export const frequencyFor=(midi,tuning=442)=>tuning*2**((midi-69)/12);
export function pitchToMidi(p){const m=/^([A-G])([#b]?)(\d)$/.exec(p);if(!m)throw Error(p);return 12*(+m[3]+1)+{C:0,D:2,E:4,F:5,G:7,A:9,B:11}[m[1]]+(m[2]==='#'?1:m[2]==='b'?-1:0);}
export const diatonic=p=>+p.at(-1)*7+'CDEFGAB'.indexOf(p[0]);
export const pitchLabel=p=>({C:'ド',D:'レ',E:'ミ',F:'ファ',G:'ソ',A:'ラ',B:'シ'}[p[0]]+(p.includes('#')?'♯':p.includes('b')?'♭':''));
export function placement(n){
 if(n.finger===0)return {short:'開放',text:'指で押さえず、開放弦。',offset:0};
 if(n.harmonic)return {short:'◇',text:'E線の中央に4指で軽く触れる自然ハーモニクス。鳴る音はミ（E6）。',offset:0};
 let offset=0;
 if(n.position===1){const semis=n.midi-STRINGS[n.string].midi;offset=semis-[0,2,4,5,7][n.finger];}
 else{const step=diatonic(STRINGS[n.string].open)+n.position+n.finger-1;const natural='CDEFGAB'[step%7]+Math.floor(step/7);offset=n.midi-pitchToMidi(natural);}
 if(n.position===1&&n.finger===2&&offset===0)return {short:'2↑',text:'高い2指。隣の指との間隔は、下の配置を目安に。',offset:0};
 const short=offset?`${n.finger}${offset<0?'↓':'↑'}`:'',text=offset?`${offset<0?'低い':'高い'}${n.finger}指。${Math.abs(offset)===1?'半音':Math.abs(offset)+'半音'}${offset<0?'低く':'高く'}取る目安。`:`${n.finger}指の位置。`;
 return {short,text,offset};
}

export function parseMeasures(specs,key) {
 return specs.map((spec,i)=>({number:i+1,key,events:spec.trim().split(/\s+/).map((token,eventIndex)=>{
  const [pitch,sf,beat,flag]=token.split('/');
  if(pitch==='r')return {rest:true,beats:Number(sf),eventIndex};
  if(!sf || !STRINGS[sf[0]] || !/^[GDAE][0-4]$/.test(sf)) throw Error(`Invalid token: ${token}`);
  const string=sf[0],finger=+sf[1],midi=pitchToMidi(pitch);
  const position=finger===0?null:flag==='h'?4:diatonic(pitch)-diatonic(STRINGS[string].open)-finger+1;
  return {pitch,midi,string,finger,position,beats:beat===undefined?.25:+beat,tie:flag==='t',harmonic:flag==='h',eventIndex,id:`${i+1}-${eventIndex}`};
 })}));
}
