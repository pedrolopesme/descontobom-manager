/** Divide mensagens com cabeçalhos de cupom sem separar regras ou links do cupom anterior. */
export function splitCouponMessages(message: string): string[] {
  const header=/^[\t ]*(?:🎟\uFE0F?[\t ]*|🏷\uFE0F?[\t ]*)?([A-Z0-9_-]{4,100})(?=[\t ]|$|[👉➡:])/gmu;
  const positions:number[]=[];
  for(const match of message.matchAll(header)) {
    const line=match[0],code=match[1];
    if(/[0-9]/.test(code)||/🎟|🏷/.test(line)) positions.push(match.index!);
  }
  if(positions.length<2)return [message];
  if(positions.length>20)throw new Error('Envie no máximo 20 cupons por vez.');
  const segments=positions.map((pos,i)=>message.slice(i===0?0:pos,positions[i+1]??message.length).trim());
  if(segments.some(x=>! /https?:\/\/[^\s<>"']+/i.test(x))) throw new Error('Cada cupom precisa ter seu próprio link. Confira a mensagem antes de enviar.');
  // Uma observação plural depois do último link descreve o lote, não apenas o último cupom.
  const last=segments[segments.length-1];
  const urls=[...last.matchAll(/https?:\/\/[^\s<>"']+/gi)];
  const afterLastUrl=(urls.at(-1)?.index ?? last.length);
  const shared=/(?:^|\n)[\t ]*(?:(?:v[aá]lidos|vigentes)\b|(?:todos|ambos|os cupons)\b[^\n]*(?:v[aá]lid|vig[eê]n|expir))/imu.exec(last);
  if(shared && shared.index>afterLastUrl) {
    const note=last.slice(shared.index).trim();
    if(!/https?:\/\//i.test(note)) for(let i=0;i<segments.length-1;i++)segments[i]+='\n\n'+note;
  }
  return segments;
}
