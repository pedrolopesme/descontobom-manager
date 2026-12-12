export const editorScript = String.raw`(() => {
 const source=document.querySelector('#description-source'), box=document.querySelector('#rich-editor'), toolbar=document.querySelector('#editor-toolbar');
 if(source && box && toolbar){
  const allowed=new Set(['P','BR','STRONG','B','EM','I','U','S','UL','OL','LI','H2','H3','H4','DL','DT','DD','BLOCKQUOTE','A','DIV','SPAN']);
  function clean(html){const doc=new DOMParser().parseFromString(html,'text/html'); function visit(node){for(const child of [...node.childNodes]) {if(child.nodeType!==1) continue; if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH'].includes(child.tagName)){child.remove();continue} visit(child); if(!allowed.has(child.tagName)){child.replaceWith(...child.childNodes);continue} for(const attr of [...child.attributes]) if(attr.name!=='href'||child.tagName!=='A') child.removeAttribute(attr.name); if(child.tagName==='A' && !/^(https?:|mailto:)/i.test(child.getAttribute('href')||'')) child.removeAttribute('href'); }} visit(doc.body);return doc.body.innerHTML;}
  box.innerHTML=clean(source.value); box.hidden=false; toolbar.hidden=false; source.hidden=true;
  let changed=false; box.addEventListener('input',()=>{changed=true});
  box.addEventListener('paste',e=>{e.preventDefault();const plain=e.clipboardData.getData('text/plain');document.execCommand('insertText',false,plain)});
  toolbar.addEventListener('mousedown',e=>{if(e.target.closest('button'))e.preventDefault()});
  toolbar.addEventListener('click',e=>{const button=e.target.closest('button');if(!button)return;const cmd=button.dataset.command; box.focus(); if(cmd==='createLink'){const link=prompt('Endereço do link (https://...)');if(!link)return;try{const u=new URL(link);if(!['http:','https:'].includes(u.protocol))throw Error();document.execCommand(cmd,false,u.href)}catch{alert('Informe um endereço HTTP ou HTTPS válido.');return}}else if(cmd==='formatBlock')document.execCommand(cmd,false,button.dataset.value);else document.execCommand(cmd,false,null);changed=true});
  source.form.addEventListener('submit',()=>{if(changed)source.value=clean(box.innerHTML)});
  const optimize=document.querySelector('#optimize-description'), status=document.querySelector('#optimize-description-status'), undo=document.querySelector('#undo-description-optimization');
  if(optimize && status && undo){
   let previous=null;
   const update=html=>{box.innerHTML=clean(html);box.dispatchEvent(new Event('input',{bubbles:true}))};
   undo.addEventListener('click',()=>{if(previous===null)return;update(previous);previous=null;undo.hidden=true;status.textContent='O texto anterior foi restaurado. Salve a oferta para aplicar.'});
   optimize.addEventListener('click',async()=>{
    const snapshot=box.innerHTML, text=box.innerText.trim(),name=source.form.querySelector('input[name=name]')?.value||'';
    if(!text){status.textContent='Escreva uma descrição antes de otimizá-la.';return}
    if(text.length>50000){status.textContent='A descrição deve ter até 50.000 caracteres.';return}
    optimize.disabled=true;undo.disabled=true;status.textContent='Otimizando descrição com IA…';
    try{
     const response=await fetch('/publicacoes/'+encodeURIComponent(optimize.dataset.id)+'/otimizar-descricao',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({description:text,name})});
     const result=await response.json();if(!response.ok)throw Error(result.error||'Não foi possível otimizar a descrição.');
     if(box.innerHTML!==snapshot||(source.form.querySelector('input[name=name]')?.value||'')!==name)throw Error('Você alterou a descrição ou o nome durante a consulta. Suas edições foram mantidas; tente novamente.');
     if(typeof result.html!=='string'||!result.html.trim())throw Error('A IA não retornou uma descrição válida.');
     const safe=clean(result.html),parsed=new DOMParser().parseFromString(safe,'text/html');
     if(!parsed.body.textContent.trim()||safe.length>50000)throw Error('A IA retornou uma descrição vazia ou longa demais.');
     previous=snapshot;update(safe);undo.hidden=false;status.textContent='Descrição otimizada. Revise e clique em Salvar alterações.';
    }catch(e){status.textContent=e.message||'Não foi possível otimizar a descrição.'}finally{optimize.disabled=false;undo.disabled=false}
   });
  }

 }
 const tabs=document.querySelector('.editor-tabs');
 if(tabs){
  const buttons=Array.from(tabs.querySelectorAll('[role="tab"]'));
  function select(button,focus=false){buttons.forEach(b=>{const active=b===button;b.setAttribute('aria-selected',String(active));b.tabIndex=active?0:-1;const panel=document.getElementById(b.getAttribute('aria-controls'));if(panel)panel.hidden=!active});if(focus)button.focus()}
  tabs.addEventListener('click',e=>{const b=e.target.closest('[role="tab"]');if(b)select(b)});
  tabs.addEventListener('keydown',e=>{const i=buttons.indexOf(document.activeElement);if(i<0)return;let next;if(e.key==='ArrowRight')next=(i+1)%buttons.length;else if(e.key==='ArrowLeft')next=(i+buttons.length-1)%buttons.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=buttons.length-1;else return;e.preventDefault();select(buttons[next],true)});
  const form=tabs.closest('form');form.addEventListener('invalid',e=>{const panel=e.target.closest('[role="tabpanel"]');if(panel){const button=buttons.find(b=>b.getAttribute('aria-controls')===panel.id);if(button)select(button)}},true);
  select(buttons[0]);tabs.hidden=false;
 }
 const reclassify=document.querySelector('#reclassify-offer'), reclassifyStatus=document.querySelector('#reclassify-status');
 if(reclassify && reclassifyStatus){
  const form=reclassify.closest('form'), clean=s=>s.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase().trim().replace(/\s+/g,'-').replace(/[^a-z0-9-]+/g,'');
  const snapshot=()=>JSON.stringify({categories:Array.from(form.querySelectorAll('input[name=category]')).map(x=>[x.value,x.checked]),removed:Array.from(form.querySelectorAll('input[name=remove_tag]')).map(x=>[x.value,x.checked]),added:form.querySelector('#new-tags').value});
  reclassify.addEventListener('click',async()=>{
   const before=snapshot();reclassify.disabled=true;reclassifyStatus.textContent='Consultando a IA…';
   try{
    const response=await fetch('/publicacoes/'+encodeURIComponent(reclassify.dataset.id)+'/reclassificar',{method:'POST',headers:{'Accept':'application/json'}});
    const result=await response.json();if(!response.ok)throw Error(result.error||'Não foi possível reclassificar.');
    if(snapshot()!==before)throw Error('Você alterou categorias ou tags durante a consulta. Suas edições foram mantidas; tente novamente.');
    const categoryInputs=Array.from(form.querySelectorAll('input[name=category]'));
    if(result.categories!==null&&(!Array.isArray(result.categories)||!result.categories.every(id=>categoryInputs.some(c=>c.value===String(id)))))throw Error('A lista de categorias mudou. Atualize a página e tente novamente.');
    if(result.tags!==null&&!Array.isArray(result.tags))throw Error('A IA retornou tags inválidas.');
    const tagInput=form.querySelector('#new-tags'),existing=Array.from(form.querySelectorAll('input[name=remove_tag]'));
    const currentNames=new Set(existing.filter(x=>!x.checked).map(x=>clean(x.parentElement.textContent))),added=tagInput.value.split(',').map(x=>x.trim()).filter(Boolean);
    added.forEach(x=>currentNames.add(clean(x)));
    for(const raw of result.tags||[]){if(typeof raw!=='string')continue;const name=raw.replace(/,/g,' ').trim(),key=clean(name);if(!key||currentNames.has(key))continue;added.push(name);currentNames.add(key)}
    const addedValue=added.join(', ');if(added.length>30||addedValue.length>2500)throw Error('As sugestões excedem o limite de tags. Revise as tags antes de tentar novamente.');
    if(result.categories!==null){const selected=new Set(result.categories.map(String));categoryInputs.forEach(x=>x.checked=selected.has(x.value))}
    if(result.tags!==null)tagInput.value=addedValue;
    form.dispatchEvent(new Event('input',{bubbles:true}));
    reclassifyStatus.textContent=(result.categories!==null&&result.categories.length===0?'A IA não encontrou categorias confiáveis. ':'')+'Sugestões prontas. Revise e clique em Salvar alterações.';
   }catch(e){reclassifyStatus.textContent=e.message||'Não foi possível reclassificar.'}finally{reclassify.disabled=false}
  });
 }
 const partner=document.querySelector('#partner-url'), partnerLink=document.querySelector('#partner-link');
 if(partner && partnerLink){partner.addEventListener('input',()=>{try{const u=new URL(partner.value.trim());if(!['http:','https:'].includes(u.protocol))throw Error();partnerLink.href=u.href;partnerLink.removeAttribute('aria-disabled')}catch{partnerLink.removeAttribute('href');partnerLink.setAttribute('aria-disabled','true')}})}
 const input=document.querySelector('#picture-url'), preview=document.querySelector('#picture-preview'), empty=document.querySelector('#picture-empty'), file=document.querySelector('#picture-file'), upload=document.querySelector('#picture-upload'), message=document.querySelector('#picture-message');
 if(input && preview){const refresh=()=>{const v=input.value.trim();try{const u=new URL(v);if(!['http:','https:'].includes(u.protocol))throw Error();preview.src=u.href;preview.hidden=false;empty.hidden=true}catch{preview.hidden=true;empty.hidden=false}};input.addEventListener('input',refresh);preview.addEventListener('error',()=>{preview.hidden=true;empty.hidden=false;empty.textContent='Não foi possível carregar a imagem.'});refresh();}
 if(upload && file){upload.addEventListener('click',async()=>{if(!file.files.length){message.textContent='Escolha uma imagem primeiro.';return}upload.disabled=true;message.textContent='Enviando imagem…';try{const data=new FormData();data.append('image',file.files[0]);const response=await fetch('/imagem/upload',{method:'POST',body:data});const result=await response.json();if(!response.ok)throw Error(result.error||'Falha ao enviar imagem.');input.value=result.url;input.dispatchEvent(new Event('input'));message.textContent='Imagem enviada. Salve a oferta para aplicar.';file.value=''}catch(e){message.textContent=e.message||'Falha ao enviar imagem.'}finally{upload.disabled=false}})}
 // --- Lista: filtros que se aplicam ao mudar, imagens quebradas e aviso já exibido ---
 document.querySelectorAll('select[data-autosubmit]').forEach(el=>el.addEventListener('change',()=>{if(el.form.requestSubmit)el.form.requestSubmit();else el.form.submit()}));
 document.querySelectorAll('img.pub-img').forEach(img=>{const broken=()=>img.classList.add('broken');if(img.complete&&!img.naturalWidth)broken();else img.addEventListener('error',broken)});
 if(/[?&]r=/.test(location.search)){const u=new URL(location.href);u.searchParams.delete('r');history.replaceState(null,'',u.pathname+u.search+u.hash)}

 // --- Edição: prévia ao vivo, contadores, desconto, checklist e alterações não salvas ---
 const ed=document.querySelector('#ed-form');
 if(ed){
  const q=s=>document.querySelector(s), field=n=>ed.querySelector('[name="'+n+'"]');
  const money=n=>'R$ '+n.toFixed(2).replace('.',',').replace(/\B(?=(\d{3})+(?!\d))/g,'.');
  const validUrl=v=>{try{const u=new URL(v);return u.protocol==='http:'||u.protocol==='https:'}catch(e){return false}};
  const name=field('name'), price=field('price'), full=field('full_price'), pic=q('#picture-url'), seoT=field('seo_title'), seoD=field('seo_description'), desc=q('#description-source'), box=q('#rich-editor'), newTags=q('#new-tags');
  const plainDesc=()=>{const html=box&&!box.hidden?box.innerHTML:(desc?desc.value:'');const d=new DOMParser().parseFromString(html,'text/html').body;return (d.textContent||'').replace(/\s+/g,' ').trim()};
  const snapshot=()=>new URLSearchParams(new FormData(ed)).toString()+'|'+(box?box.innerHTML:'');
  let initial=null;
  function update(){
   const p=parseFloat(price.value), f=parseFloat(full.value), pct=f>p&&p>0?Math.round((f-p)/f*100):0, bad=f>0&&p>0&&f<p;
   full.setCustomValidity(bad?'O preço original deve ser zero ou maior que o preço da oferta.':'');
   const hint=q('#ed-discount');
   if(hint){hint.className='hint'+(bad?' bad':'');hint.textContent=!(p>0)?'Informe o preço da oferta.':bad?'O preço original está menor que o da oferta.':pct?'Desconto de '+pct+'% · economia de '+money(f-p)+'.':'Sem desconto exibido: o preço original é zero ou igual ao da oferta.'}
   const nm=name.value.trim();
   q('#pv-name').textContent=nm||'Sem nome';
   q('#pv-price').textContent=p>0?money(p):'—';
   q('#pv-full').textContent=pct?money(f):'';
   const pp=q('#pv-pct');pp.textContent=pct?'-'+pct+'%':'';pp.hidden=!pct;
   const img=q('#pv-img'), u=pic.value.trim();if(validUrl(u)){if(img.getAttribute('src')!==u)img.src=u;img.hidden=false}else img.hidden=true;
   document.querySelectorAll('[data-count-for]').forEach(c=>{const el=field(c.dataset.countFor);if(!el)return;const n=el.value.length,rec=+c.dataset.rec;c.textContent=n+' / '+rec+(c.dataset.countFor==='name'?'':' recomendados');c.classList.toggle('over',n>rec)});
   const text=plainDesc();
   q('#serp-title').textContent=seoT.value.trim()||nm||'Título da oferta';
   q('#serp-desc').textContent=seoD.value.trim()||text.slice(0,160)||'Sem descrição.';
   const cats=ed.querySelectorAll('input[name=category]:checked').length, all=ed.querySelectorAll('input[name=category]').length;
   const tc=q('#tax-count');if(tc)tc.textContent=cats;
   const cs=q('#cat-summary');if(cs)cs.textContent='('+cats+' de '+all+' selecionadas)';
   const added=(newTags?newTags.value:'').split(',').map(x=>x.trim()).filter(Boolean);
   const prev=q('#new-tags-preview');if(prev){prev.textContent='';added.forEach(t=>{const s=document.createElement('span');s.className='chip';s.textContent=t;prev.appendChild(s)})}
   const kept=Array.from(ed.querySelectorAll('input[name=remove_tag]')).filter(x=>!x.checked).length;
   const checks={picture:validUrl(u)&&!(img.dataset.broken==='1'),discount:pct>0,description:text.length>=40,seo:seoT.value.length<=60&&seoD.value.length<=160,category:cats>0,tags:kept+added.length>0};
   let ok=0;document.querySelectorAll('#ed-checklist [data-check]').forEach(li=>{const v=!!checks[li.dataset.check];li.classList.toggle('ok',v);if(v)ok++});
   const sum=q('#check-summary');if(sum)sum.textContent=ok+'/6';
   if(initial!==null){const dirty=snapshot()!==initial, bar=q('#ed-savebar');bar.classList.toggle('dirty',dirty);q('#ed-dirty').textContent=dirty?'Alterações não salvas':'Nenhuma alteração'}
  }
  const pvImg=q('#pv-img');pvImg.addEventListener('error',()=>{pvImg.dataset.broken='1';pvImg.hidden=true;update()});pvImg.addEventListener('load',()=>{if(pvImg.dataset.broken){delete pvImg.dataset.broken;update()}});
  ed.addEventListener('input',update);ed.addEventListener('change',update);
  const filter=q('#cat-filter');
  if(filter)filter.addEventListener('input',()=>{const v=filter.value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();ed.querySelectorAll('.taxonomy-checks label').forEach(l=>{l.hidden=!!v&&!l.textContent.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().includes(v)})});
  update();
  setTimeout(()=>{initial=snapshot();update()},0);
  document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='s'){e.preventDefault();if(ed.requestSubmit)ed.requestSubmit();else ed.submit()}});
 }
})();`;
