type Credentials={client_email:string;private_key:string};
import { decrypt } from './crypto';
interface Env { DB?:D1Database; FIREBASE_SERVICE_ACCOUNT?:string; SETTINGS_ENCRYPTION_KEY?:string }
// A credencial vem da secret do Worker ou, se ausente, de Configurações → Firebase (JSON cifrado em app_settings).
async function firebaseConfig(env:Env):Promise<{account:string;bucket:string}|null>{
 let account=env.FIREBASE_SERVICE_ACCOUNT||'',bucket='amadeus-632a3.appspot.com';
 if(env.DB){
  const rows=(await env.DB.prepare("SELECT key,value FROM app_settings WHERE key IN ('firebaseKey','firebaseBucket')").all<{key:string;value:string}>()).results;
  const stored=Object.fromEntries(rows.map(r=>[r.key,r.value]));
  if(stored.firebaseBucket?.trim())bucket=stored.firebaseBucket.trim();
  if(!account&&stored.firebaseKey&&env.SETTINGS_ENCRYPTION_KEY)account=await decrypt(stored.firebaseKey,env.SETTINGS_ENCRYPTION_KEY);
 }
 return account?{account,bucket}:null;
}
const encode = (data:Uint8Array) => btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const json64 = (v:unknown) => encode(new TextEncoder().encode(JSON.stringify(v)));
export async function uploadImage(request:Request, env:Env):Promise<Response> {
 const answer=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 if(request.method!=='POST')return answer({error:'Método não permitido'},405);
 if(request.headers.get('Origin')!==new URL(request.url).origin)return answer({error:'Origem inválida'},403);
 let config:{account:string;bucket:string}|null=null;
 try{config=await firebaseConfig(env)}catch(e){console.error('Firebase settings error:',e);return answer({error:'Não foi possível ler a credencial do Firebase salva nas Configurações. Cadastre o JSON novamente.'},503)}
 if(!config)return answer({error:'Credencial do Firebase não configurada. Cadastre o JSON da conta de serviço em Configurações.'},503);
 const size=Number(request.headers.get('Content-Length'));if(size>11*1024*1024)return answer({error:'Imagem deve ter no máximo 10 MB.'},413);
 const form=await request.formData(), file=form.get('image');
 if(!(file instanceof File)||!file.size||file.size>10*1024*1024)return answer({error:'Selecione uma imagem de até 10 MB.'},400);
 const bytes=new Uint8Array(await file.arrayBuffer());
 let type='',ext='';
 if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff){type='image/jpeg';ext='jpg'}
 else if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)){type='image/png';ext='png'}
 else if(bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP'){type='image/webp';ext='webp'}
 else if(bytes.length>=6&&['GIF87a','GIF89a'].includes(String.fromCharCode(...bytes.slice(0,6)))){type='image/gif';ext='gif'}
 else return answer({error:'Use uma imagem JPEG, PNG, WebP ou GIF válida.'},400);
 try {
  const account=JSON.parse(config.account) as Credentials;
  const pem=account.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const now=Math.floor(Date.now()/1000), aud='https://oauth2.googleapis.com/token';
  const signing=json64({alg:'RS256',typ:'JWT'})+'.'+json64({iss:account.client_email,scope:'https://www.googleapis.com/auth/devstorage.read_write',aud,iat:now,exp:now+3600});
  const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(signing));
  const tokenResponse=await fetch(aud,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signing+'.'+encode(new Uint8Array(sig))})});
  if(!tokenResponse.ok)throw new Error('Firebase authentication failed '+tokenResponse.status);
  const token=await tokenResponse.json() as {access_token:string};
  const bucket=config.bucket, path='manager-uploads/'+crypto.randomUUID()+'.'+ext, downloadToken=crypto.randomUUID();
  const boundary='manager-'+crypto.randomUUID();
  const meta=JSON.stringify({name:path,contentType:type,metadata:{firebaseStorageDownloadTokens:downloadToken}});
  const body=new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,bytes,`\r\n--${boundary}--\r\n`]);
  const sent=await fetch(`https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=multipart`,{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'multipart/related; boundary='+boundary},body});
  if(!sent.ok)throw new Error('Firebase upload failed '+sent.status);
  return answer({url:`https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(path)}?alt=media&token=${downloadToken}`});
 }catch(e){console.error('Image upload error:',e);return answer({error:'Não foi possível enviar a imagem ao Firebase. Verifique a configuração e tente novamente.'},502)}
}
