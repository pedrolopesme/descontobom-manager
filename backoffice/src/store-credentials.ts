export const storeCredentials:Record<string,{key:string;label:string}[]>={
  'shopee.com.br':[{key:'app_key',label:'App ID / App Key'},{key:'app_secret',label:'App Secret'}],
  'aliexpress.com':[{key:'app_key',label:'App Key'},{key:'app_secret',label:'App Secret'},{key:'tracking_id',label:'Tracking ID'}],
};
export const credentialKey=(domain:string,key:string)=>`storeCredential:${domain}:${key}`;
export async function encryptStoreCredential(value:string,key:string){
  const raw=Uint8Array.from(atob(key),c=>c.charCodeAt(0));
  if(raw.length!==32)throw Error('Chave inválida');
  const k=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},k,new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...iv))+'.'+btoa(String.fromCharCode(...new Uint8Array(encrypted)));
}
