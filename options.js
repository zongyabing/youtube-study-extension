const el=id=>document.getElementById(id);
chrome.storage.local.get(['aiModel','aiEnabled','aiKey']).then(c=>{el('model').value=c.aiModel||'';el('enabled').checked=!!c.aiEnabled;el('status').textContent=c.aiKey?'已保存密钥，页面不回显。':'尚未配置 API；不会发起付费请求。';});
el('save').onclick=async()=>{
 const c=await chrome.storage.local.get('aiKey'),key=el('key').value.trim()||c.aiKey,model=el('model').value.trim(),enabled=el('enabled').checked;
 if(enabled&&(!key||!model)){el('status').textContent='请填写密钥和模型 ID。';return;}
 if(enabled&&!await chrome.permissions.request({origins:['https://api.openai.com/*']})){el('status').textContent='未允许 API 连接，尚未开启。';return;}
 await chrome.storage.local.set({aiKey:key||'',aiModel:model,aiEnabled:enabled});el('key').value='';el('status').textContent='已保存。返回 YouTube，刷新一次即可应用。';
};
el('remove').onclick=async()=>{await chrome.storage.local.remove('aiKey');await chrome.storage.local.set({aiEnabled:false});el('key').value='';el('enabled').checked=false;el('status').textContent='已关闭并删除密钥。';};
