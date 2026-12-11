export const logStreamScript = String.raw`(() => {
 const status=document.getElementById('stream-status');
 let busy=false;
 async function refresh(){
  if(busy || document.hidden)return;
  busy=true;
  try{
   const response=await fetch(location.href,{cache:'no-store',credentials:'same-origin'});
   if(!response.ok)throw new Error('HTTP '+response.status);
   const html=await response.text(),doc=new DOMParser().parseFromString(html,'text/html');
   for(const id of ['logs-results','logs-pagination']){const current=document.getElementById(id),next=doc.getElementById(id);if(!current||!next)throw new Error('Resposta inválida');current.replaceChildren(...next.childNodes)}
   if(status)status.textContent='Atualizado às '+new Date().toLocaleTimeString('pt-BR');
  }catch(_error){if(status)status.textContent='Falha ao atualizar. Tentaremos novamente.'}
  finally{busy=false}
 }
 setInterval(refresh,10000);
})();`;
