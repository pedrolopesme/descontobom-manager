import { adminify } from './admin';
interface Env { CATALOG_DB: D1Database }
type Category = { id:number; name:string; slug:string; description:string };
const esc=(s:unknown)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const wrap=(content:string)=>adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Categorias | Manager</title><style>.cat-list{display:grid;gap:10px}.cat-item{display:flex;align-items:center;justify-content:space-between;gap:16px}.cat-item p{margin:4px 0}.cat-form{max-width:780px}.cat-form label{display:block;font-weight:650;margin:18px 0}.cat-form input,.cat-form textarea{display:block;margin-top:6px}.cat-form textarea{min-height:150px;resize:vertical}.cat-form small{display:block;color:#766f83;font-weight:400;margin-top:5px}@media(max-width:600px){.cat-item{align-items:flex-start;flex-direction:column}}</style></head><body><header></header><main>${content}</main></body></html>`,'categories');
export async function categories(request:Request,env:Env,headers:Record<string,string>):Promise<Response>{
 const url=new URL(request.url),match=url.pathname.match(/^\/categorias\/(\d+)$/),create=url.pathname==='/categorias/nova';
 if(request.method==='GET' && url.pathname==='/categorias'){
  const rows=await env.CATALOG_DB.prepare("SELECT id,name,slug,COALESCE(description,'') AS description FROM categories WHERE deleted_at IS NULL ORDER BY name").all<Category>();
  return new Response(wrap(`<div class="page-heading"><div><div class="page-kicker">Catálogo</div><h1>Categorias</h1><p>Organize as categorias e explique ao classificador quais ofertas pertencem a cada uma.</p></div><a class="primary-link" href="/categorias/nova">Nova categoria</a></div>${url.searchParams.has('salvo')?'<div class="success">Categoria salva.</div>':''}<div class="cat-list">${rows.results.map(c=>`<article class="card cat-item"><div><strong>${esc(c.name)}</strong><p>${esc(c.description)||'<span class="muted">Sem descrição para o classificador.</span>'}</p><small class="muted">/${esc(c.slug)}</small></div><a class="button" href="/categorias/${c.id}">Editar</a></article>`).join('')||'<div class="card empty-state">Nenhuma categoria cadastrada.</div>'}</div>`),{headers});
 }
 if(!match&&!create)return new Response('Não encontrado',{status:404,headers});
 const id=match?Number(match[1]):null;
 const current=id?await env.CATALOG_DB.prepare("SELECT id,name,slug,COALESCE(description,'') AS description FROM categories WHERE id=? AND deleted_at IS NULL").bind(id).first<Category>():null;
 if(id&&!current)return new Response('Categoria não encontrada',{status:404,headers});
 if(request.method==='GET')return new Response(wrap(`<a class="back-link" href="/categorias">← Voltar para categorias</a><h1>${id?'Editar categoria':'Nova categoria'}</h1><p>A descrição orienta a classificação das próximas ofertas.</p><form class="card cat-form" method="post"><label>Nome<input name="name" required maxlength="100" value="${esc(current?.name)}"></label><label>Slug<input name="slug" required maxlength="100" pattern="[a-z0-9]+(-[a-z0-9]+)*" value="${esc(current?.slug)}" ${id?'readonly':''}><small>${id?'O endereço permanece fixo para preservar os links existentes.':'Use letras minúsculas, números e hífens. Ex.: casa-e-decoracao.'}</small></label><label>Descrição para classificação<textarea name="description" maxlength="2000" placeholder="Explique quais produtos pertencem a esta categoria e, se necessário, quais não pertencem.">${esc(current?.description)}</textarea><small>Ex.: celulares, notebooks e acessórios eletrônicos; não inclui eletrodomésticos.</small></label><button>Salvar categoria</button></form>`),{headers});
 if(request.method!=='POST')return new Response('Método não permitido',{status:405,headers});
 if(request.headers.get('Origin')!==url.origin)return new Response('Origem inválida',{status:403,headers});
 const f=await request.formData(),name=String(f.get('name')||'').trim(),slug=id?current!.slug:String(f.get('slug')||'').trim(),description=String(f.get('description')||'').trim();
 if(!name||name.length>100||description.length>2000||slug.length>100||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))return new Response('Dados inválidos.',{status:400,headers});
 const duplicate=await env.CATALOG_DB.prepare('SELECT id FROM categories WHERE slug=? AND id<>?').bind(slug,id||0).first();
 if(duplicate)return new Response('Já existe uma categoria com este slug.',{status:409,headers});
 if(id)await env.CATALOG_DB.prepare("UPDATE categories SET name=?,description=?,updated_at=datetime('now') WHERE id=? AND deleted_at IS NULL").bind(name,description,id).run();
 else await env.CATALOG_DB.prepare("INSERT INTO categories(name,slug,description,created_at,updated_at) VALUES(?,?,?,datetime('now'),datetime('now'))").bind(name,slug,description).run();
 return new Response(null,{status:303,headers:{Location:'/categorias?salvo=1','Cache-Control':'no-store'}});
}
