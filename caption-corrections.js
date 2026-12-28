// Reviewed corrections only; raw captions and word timings remain intact.
(function(root){
 function apply(rows,videoId){
  const result=rows.map(r=>({...r})),changes=[];
  if(videoId==='xe3GmH-mBQI'){
   const terms=[];
   for(const row of result)for(const m of row.text.matchAll(/\S+/g))terms.push({row,at:m.index,word:m[0]});
   for(let i=4;i<terms.length-3;i++){
    const {row,at,word}=terms[i];
    if(!/^L[.,!?]?$/i.test(word)||!/^throw the towel l[.,!?]? you wipe it$/i.test(terms.slice(i-3,i+4).map(t=>t.word).join(' ')))continue;
    row.text=row.text.slice(0,at)+'in'+row.text.slice(at+1);
    changes.push({time:row.time,before:'throw the towel L',after:'throw the towel in',reason:'已核对本段原声'});
   }
  }
  if(videoId!=='YCmJGiEaUlU')return {rows:result,changes};
  const words=[];result.forEach((row,ri)=>{if(row.time>=115&&row.time<=135)for(const match of row.text.matchAll(/\S+/g))words.push({ri,start:match.index,token:match[0]});});
  const normalize=t=>t.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g,'');
  for(let i=1;i+2<words.length;i++){
   const group=words.slice(i-1,i+3).map(w=>normalize(w.token));
   // Require the complete local context, not a global replacement of “manned”.
   if(!/^well man{1,2}ed well spoken$/.test(group.join(' ')))continue;
   const w=words[i],row=result[w.ri],before=w.token,after=before.replace(/man{1,2}ed/i,'mannered');
   row.text=row.text.slice(0,w.start)+after+row.text.slice(w.start+before.length);
   changes.push({time:row.time,before,after,reason:'用户截图的视频字幕显示 well mannered；仅修正本视频约 02:05 的明确转写错误。'});
  }
  return {rows:result,changes};
 }
 root.YTStudyCaptionCorrections={apply};
})(typeof window==='object'?window:globalThis);
