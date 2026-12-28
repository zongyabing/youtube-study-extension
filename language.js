// Local display filter. Keep source captions, word offsets and edit keys intact.
window.StudyLanguage=(()=>{
 const model=window.StudyDetector;
 const names=new Intl.DisplayNames(['zh-Hans'],{type:'language'});
 const codes=[...new Set([...model.supportedLanguages.map(x=>model.toISO2(x)),'lo','ne','pa','ms','sw','ka','si','az','uz','ml','mr','eu','ca'].filter(x=>x&&/^[a-z]{2,3}$/.test(x)))];
 const label=c=>names.of(c);
 const aliases={zh:'中文|汉语|漢語|华语|普通话|mandarin|chinese',en:'英文|英语|英語|english',es:'西班牙语|西班牙語|西语|西語|español|spanish',fr:'法文|法语|法語|french|français',de:'德语|德語|德文|german|deutsch',ja:'日文|日语|日語|日本語|japanese',ko:'韩语|韓語|韩文|korean',it:'意大利语|意大利語|italian',pt:'葡萄牙语|葡语|portuguese',ru:'俄语|俄語|russian',ar:'阿拉伯语|阿拉伯語|arabic',th:'泰语|泰語|thai'};
 function fromTitle(title){
  const t=title.toLowerCase();
  for(const c of codes.filter(c=>c!=='zh'&&c!=='en').concat('en','zh')){
   if((aliases[c]||label(c)).split('|').some(n=>/^[a-z]/.test(n)?new RegExp('\\b'+n+'\\b','i').test(t):t.includes(n)))return c;
  }
 }
 const scriptGroups={zh:'Han',ja:'Han Hiragana Katakana',ko:'Hangul Han',hi:'Devanagari',mr:'Devanagari',ne:'Devanagari',ar:'Arabic',fa:'Arabic',ur:'Arabic',he:'Hebrew',yi:'Hebrew',ru:'Cyrillic',uk:'Cyrillic',bg:'Cyrillic',be:'Cyrillic',sr:'Cyrillic Latin',kk:'Cyrillic Latin',mk:'Cyrillic',th:'Thai',km:'Khmer',my:'Myanmar',lo:'Lao',el:'Greek',bn:'Bengali',am:'Ethiopic',hy:'Armenian',ka:'Georgian',gu:'Gujarati',pa:'Gurmukhi',te:'Telugu',ta:'Tamil',kn:'Kannada',ml:'Malayalam',si:'Sinhala',mn:'Cyrillic Mongolian',tt:'Cyrillic Latin'};
 const scripts=c=>scriptGroups[c]||'Latin';
 function create(videoId,refresh){
  const key='study-language-v1-'+videoId;
  const select=document.createElement('select');
  select.id='study-language';select.setAttribute('aria-label','学习语言');select.title='只显示学习语言 · 为此视频记住选择';
  select.add(new Option('自动','auto'));
  for(const c of codes.sort((a,b)=>label(a).localeCompare(label(b),'zh')))select.add(new Option(label(c),c));
  select.value=localStorage.getItem(key)||'auto';if(!select.value)select.value='auto';
  select.onchange=()=>{try{localStorage.setItem(key,select.value);if(select.value!=="auto")localStorage.setItem("study-last-language",select.value)}catch{}refresh()};
  document.getElementById('toggle-chunks').after(select);
  let source,auto,practice;
  function filter(rows,raw,prepared,title){
   if(source!==raw){
    source=raw;
    practice=/练习|練習|口语|口語|听力|聽力|\d+\s*句|phrases|practice|sentences/i.test(title);
    const available=prepared?.drill?new Set(raw.map(r=>r.lang)):null;
    for(const o of select.options)o.hidden=o.value!=='auto'&&!!available&&!available.has(o.value);
    if(select.selectedOptions[0]?.hidden)select.value='auto';
    const sample=raw.slice(0,80).map(r=>r.text).join(' ').slice(0,4000);
    const hint=fromTitle(title);
    const last=localStorage.getItem('study-last-language');
    const ranked=model.detectAll(sample);
    const preferred=last&&ranked.slice(0,3).some(x=>x.lang===last)?last:null;
    auto=prepared?.language||(prepared?'en':null)||hint||preferred||ranked[0]?.lang||last;

    if(auto&&!codes.includes(auto)&&/^[a-z]{2,3}$/.test(auto)&&![...select.options].some(o=>o.value===auto))select.add(new Option(label(auto),auto));
    select.options[0].textContent=auto?'自动 · '+label(auto):'自动';
   }
   const target=select.value==='auto'?auto:select.value;
   if(!target)return rows;
   if(prepared&&!prepared.drill&&!prepared.speech)return target===(prepared.language||'en')?rows:[];
   if(prepared?.speech&&target===auto&&!codes.includes(auto))return rows;
   const allowed=scripts(target).split(' ').map(s=>'\\p{Script='+s+'}').join('');
   const has=new RegExp('['+allowed+']','u');
   const foreign=new RegExp('(?:(?!['+allowed+'])\\p{L}[\\p{M}]*)+','gu');
   const result=[];
   // In repeated drills, a phonetic transcription of a prompt may surround
   // matching phrases in adjacent cues. Match only complete word sequences.
   const echo=new Map();
   if(practice&&!prepared&&scripts(target)==='Latin'){
    const norm=x=>x.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu,'');
    for(let i=1;i<rows.length;i++){
     const a=rows[i-1],b=rows[i];
     if(a.basis!=='text_inference'||b.basis!=='text_inference'||b.time-a.time>18||a._ms||b._ms||echo.has(a))continue;
     const left=a.text.split(/\s+/),right=b.text.split(/\s+/);
     for(let n=Math.min(16,left.length,right.length);n>=2;n--){
      const tail=left.slice(-n);
      if(!tail.every((x,k)=>norm(x)&&norm(x)===norm(right[k])))continue;
      const score=model.detectAll(tail.join(' '))[0];
      if(score?.lang!==target||score.accuracy<.25)break;
      if([left.slice(0,-n),right.slice(n)].some(z=>z.length>3||z.length&&model.detectAll(z.join(' ')).some(x=>x.lang===target&&x.accuracy>.15)))break;
      if(left.length>n)echo.set(a,{skip:left.length-n,n});
      if(right.length>n)echo.set(b,{skip:0,n});
      break;
     }
    }
   }
   for(let r of rows){
    const match=echo.get(r);
    if(match){
     const tokens=r.text.split(/\s+/),step=r._duration/tokens.length;
     r={...r,text:tokens.slice(match.skip,match.skip+match.n).join(' '),_start:r._start+match.skip,time:r.time+step*match.skip,_duration:step*match.n,endMs:Math.round(1000*(r.time+step*(match.skip+match.n)))};
    }
    const tag=String(r.lang||r.language||'').toLowerCase().split('-')[0];
    if(tag&&/^[a-z]{2,3}$/.test(tag)){if(tag===target)result.push(r);continue}
    if(r.nonSpeech||(!has.test(r.text)&&/\p{L}/u.test(r.text)))continue;
    if(target==='zh'&&/[ぁ-ヿ가-힣]/u.test(r.text))continue;
    let text=r.text;
    const mixed=foreign.test(text);foreign.lastIndex=0;
    if(mixed){
     const rawTokens=r.text.split(/\s+/),first=rawTokens.findIndex(x=>has.test(x));
     let last=rawTokens.length-1;while(last>first&&!has.test(rawTokens[last]))last--;
     if(first>0||last<rawTokens.length-1){
      const at=i=>r._ms?.[r._start+i]!=null?r._ms[r._start+i]/1000:r.time+r._duration*i/rawTokens.length;
      const time=at(first),end=at(last+1);
      text=rawTokens.slice(first,last+1).join(' ');
      r={...r,_start:r._start+first,time,_duration:end-time,endMs:Math.round(end*1000)};
     }
     // Trim a translation separated by punctuation before stripping other scripts.
     text=text.split(/\s*(?:[|｜\n]|\s[-–—/]\s)\s*/u).filter(x=>has.test(x)).join(' ');
     text=text.replace(foreign,' ').replace(/\s+/g,' ').replace(/^[\s，。！？、：:;,-]+|[\s，。：、-]+$/gu,'').trim();
     if(!has.test(text))continue;
    }
    if((!prepared||prepared.speech)&&(practice||select.value!=='auto')&&text.length<450){
     const scores=model.detectAll(text),best=scores[0];
     if(best&&best.lang!==target&&scripts(best.lang)===scripts(target)&&best.accuracy>=.23&&!scores.some(x=>x.lang===target&&x.accuracy>.06))continue;
    }
    const parts=text.split(/\s+/);
    const repeat=practice&&r.basis==='text_inference'&&parts.length>=2&&parts.length%2===0&&parts.slice(0,parts.length/2).every((p,i)=>p.toLowerCase()===parts[i+parts.length/2].toLowerCase());
    const count=repeat?2:1;
    for(let i=0;i<count;i++){
     const n=parts.length/count,off=n*i;
     const start=r._start+off;
     const time=r._ms?.[start]!=null?r._ms[start]/1000:r.time+r._duration*i/count;
     const end=i+1<count?(r._ms?.[start+n]!=null?r._ms[start+n]/1000:r.time+r._duration/count):r.time+r._duration;
     const row={...r,text:parts.slice(off,off+n).join(' '),time,_duration:end-time,_start:start,_boundary:r._boundary||repeat};
     if(mixed)delete row._ms;
     result.push(row);
    }
   }
   return result;
  }
  return {filter,select,current:()=>select.value==='auto'?auto:select.value};
 }
 return {create};
})();
