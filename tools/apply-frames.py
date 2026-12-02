# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Jeroen van de Graaf
#
# Aplica a moldura do site às páginas: Laboratório (Encrypt, Segredo, Amigo Oculto: barra escura, fim
# «Mais no Laboratório») e Soluções (Votação, Sorteios, Embaralhamento: cabeçalho da página inicial, fim
# «Para usar na sua organização»). Reescreve só o que está entre os marcadores FRAME-*; pode rodar de novo.
# Uso: python3 tools/apply-frames.py
import re, html
import os
ROOT=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..") + "/"
LAB=[("encrypt/index.html","/encrypt/","Encrypt"),("segredo/index.html","/segredo/","Segredo"),("amigo-oculto/index.html","/amigo-oculto/","Amigo Oculto")]
LAB_DESC={"/encrypt/":"Cifra clássica e pós-quântica, lado a lado.","/segredo/":"Divida um segredo entre pessoas de confiança.","/amigo-oculto/":"Cada um recebe o seu amigo pelo próprio link."}
SOL=[("votacao/index.html","votacao","Votação",["Eleições com até 10.000 eleitores","Autenticação conforme o estatuto","Ata"],"Conte como é a sua eleição. Respondemos com uma proposta.","Votação segura"),
     ("votacao-ng/index.html","votacao","Votação",["Eleições com até 10.000 eleitores","Autenticação conforme o estatuto","Ata"],"Conte como é a sua eleição. Respondemos com uma proposta.","Votação segura"),
     ("LucentSorteios.html","sorteios","Sorteios",["Seleções públicas e amostras para auditoria","Carimbo do tempo ICP-Brasil, com valor jurídico","Ata"],"Conte o que precisa ser sorteado, e para quem. Respondemos com uma proposta.","Orçamento: sorteio verificável"),
     ("embaralhamento/index.html","conformidade","Conformidade",["Publicação verificável de dados salariais","Cruzar listas sem revelar quem está nelas (PSI)","Cadeia de custódia de documentos e evidências"],"Conte o que você precisa provar, e para quem. Conversamos sobre um piloto.","Piloto: conformidade sem exposição"),
     ("cruzamento/index.html","conformidade","Conformidade",["Publicação verificável de dados salariais","Cruzar listas sem revelar quem está nelas (PSI)","Cadeia de custódia de documentos e evidências"],"Conte o que você precisa provar, e para quem. Conversamos sobre um piloto.","Piloto: conformidade sem exposição")]
import urllib.parse
q=lambda s: urllib.parse.quote(s, safe="")

LOGO = ('<svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
        '<path d="M50 5 L95 27.5 L95 72.5 L50 95 L5 72.5 L5 27.5 Z"/><path d="M50 5 L50 95 M5 27.5 L95 72.5 M95 27.5 L5 72.5"/></svg>'
        '<span><span class="lm">LUCENT</span><span class="ls">CRYPTO_SYSTEMS</span></span>')

def css(top):
    return f'''/* FRAME-BEGIN (moldura do site: Laboratório ou Soluções; mesma em todas as páginas; design de Gabriel) */
.lcf-bar {{ margin: calc(-1 * {top}) calc(-1 * max(16px, env(safe-area-inset-left, 0px))) 24px; font-family: "Space Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: transparent; position: relative; z-index: 1; }}
.lcf-in {{ max-width: 1200px; margin: 0 auto; padding: 22px 24px 6px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 24px; }}
.lcf-logo {{ display: inline-flex; align-items: center; gap: 15px; color: #2a2825; text-decoration: none; white-space: nowrap; }}
.lcf-logo svg {{ width: 30px; height: 30px; flex: none; }}
.lcf-logo span.lm {{ display: block; font: 800 1rem/1 "Space Grotesk", system-ui, sans-serif; letter-spacing: 4px; color: #2a2825; }}
.lcf-logo span.ls {{ display: block; font: 700 .6rem/1 "Space Grotesk", system-ui, sans-serif; letter-spacing: 1px; color: #8b7355; margin-top: 3px; }}
.lcf-nav {{ display: flex; flex-wrap: wrap; gap: 6px 20px; font-size: 14.5px; font-weight: 600; }}
.lcf-nav a {{ text-decoration: none; padding-bottom: 2px; border-bottom: 2px solid transparent; color: #6d655c; }}
.lcf-nav a:hover {{ color: #8b7355; }}
.lcf-nav a[aria-current="page"] {{ color: #2a2825; border-color: #8b7355; }}
.lcf-nav a.lcf-muted {{ color: #9a9083; }}
.lcf-tag {{ font: 700 .65rem "Fira Code", ui-monospace, Menlo, monospace; letter-spacing: .08em; text-transform: uppercase; color: #7a6650; border: 1px solid #e0dcd4; padding: 4px 10px; background: #ffffff; }}
.lcf-btn {{ display: inline-flex; align-items: center; min-height: 40px; padding: 12px 18px; font-weight: 800; letter-spacing: .04em; font-size: 14px; text-decoration: none; background: #2a2825; color: #ffffff; border-radius: 0; }}
.lcf-btn:hover {{ background: #8b7355; }}
.lcf-end {{ position: relative; z-index: 1; background: #ffffff; color: #2a2825; border: 1px solid #e0dcd4; border-radius: 0; box-shadow: 20px 20px 0 #efebe2; padding: 36px 40px; display: grid; gap: 16px; }}
.lcf-end h2 {{ margin: 0; font: 400 1.6rem "Libre Baskerville", Georgia, serif; }}
.lcf-end .lcf-cards {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }}
.lcf-kick {{ font: 700 .65rem "Fira Code", ui-monospace, Menlo, monospace; letter-spacing: .08em; text-transform: uppercase; color: #7a6650; margin: 0; }}
.lcf-end a.lcf-card {{ background: #fafafa; border: 1px solid #eeeeee; padding: 16px; text-decoration: none; color: #2a2825; display: grid; gap: 4px; }}
.lcf-end a.lcf-card:hover {{ border-color: #8b7355; }}
.lcf-end a.lcf-card b {{ font: 400 1.1rem "Libre Baskerville", Georgia, serif; }} .lcf-end a.lcf-card span {{ color: #6d655c; font-size: 14px; }}
.lcf-end p {{ margin: 0; color: #6d655c; font-size: 14px; }} .lcf-end p a {{ color: #5a4a35; }}
.lcf-solend {{ grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); align-items: center; gap: 24px; }}
.lcf-solend ul {{ margin: 8px 0 0; padding-left: 20px; display: grid; gap: 4px; }}
.lcf-solend .lcf-box {{ background: #fafafa; border: 1px solid #eeeeee; padding: 20px; display: grid; gap: 12px; justify-items: start; }}
.lcf-solend .lcf-box p {{ margin: 0; color: #2a2825; }}
@media (max-width: 700px) {{ .lcf-in {{ padding: 16px 16px 4px; }} .lcf-end {{ padding: 24px 18px; box-shadow: 10px 10px 0 #efebe2; }} }}
/* FRAME-END */
'''

def lab_bar(cur):
    nav="".join(f'<a href="{p}"{" aria-current=\"page\"" if p==cur else ""}>{n}</a>' for _,p,n in LAB)
    return f'''<!-- FRAME-BAR -->
<div class="lcf-bar lcf-lab" id="lcfBar"><div class="lcf-in">
  <a class="lcf-logo" href="/pt/#laboratorio">{LOGO}</a>
  <nav class="lcf-nav" aria-label="Laboratório">{nav}</nav>
  <span class="lcf-tag">Demonstração</span>
</div></div>
<!-- /FRAME-BAR -->
'''
def lab_end(cur):
    cards="".join(f'<a class="lcf-card" href="{p}"><b>{n}</b><span>{LAB_DESC[p]}</span></a>' for _,p,n in LAB if p!=cur)
    return f'''<!-- FRAME-END -->
<section class="lcf-end lcf-labend" id="lcfEnd" aria-label="Mais no Laboratório">
  <p class="lcf-kick">Mais no Laboratório</p>
  <div class="lcf-cards">{cards}</div>
  <p>Feito pela <a href="/pt/">LucentCrypto</a>, que faz sorteios, publicações de dados e votações verificáveis para organizações.</p>
</section>
<!-- /FRAME-END -->
'''
NAV=[("sorteios","Sorteios"),("conformidade","Conformidade"),("votacao","Votação"),("servicos","Serviços")]
def sol_bar(cur):
    nav="".join(f'<a href="/pt/#{a}"{" aria-current=\"page\"" if a==cur else ""}>{n}</a>' for a,n in NAV)+'<a class="lcf-muted" href="/pt/#laboratorio">Laboratório</a>'
    return f'''<!-- FRAME-BAR -->
<div class="lcf-bar lcf-sol" id="lcfBar"><div class="lcf-in">
  <a class="lcf-logo" href="/pt/">{LOGO}</a>
  <nav class="lcf-nav" aria-label="Principal">{nav}</nav>
  <a class="lcf-btn" href="/pt/#contato">Fale conosco</a>
</div></div>
<!-- /FRAME-BAR -->
'''
def sol_end(items, text, subject):
    lis="".join(f"<li>{html.escape(i)}</li>" for i in items)
    return f'''<!-- FRAME-END -->
<section class="lcf-end lcf-solend" id="lcfEnd" aria-label="Para usar na sua organização">
  <div><h2>Para usar na sua organização</h2><ul>{lis}</ul></div>
  <div class="lcf-box"><p>{html.escape(text)}</p><a class="lcf-btn" href="mailto:info@lucentcrypto.org?subject={q(subject)}">info@lucentcrypto.org</a></div>
</section>
<!-- /FRAME-END -->
'''

def apply(path, bar, end, top):
    p=ROOT+path; s=open(p).read()
    s=re.sub(r"/\* FRAME-BEGIN.*?/\* FRAME-END \*/\n", "", s, flags=re.S)
    s=re.sub(r"<!-- FRAME-BAR -->.*?<!-- /FRAME-BAR -->\n", "", s, flags=re.S)
    s=re.sub(r"<!-- FRAME-END -->.*?<!-- /FRAME-END -->\n", "", s, flags=re.S)
    i=s.index("</style>"); s=s[:i]+css(top)+s[i:]
    i=s.index("<body>")+len("<body>\n"); s=s[:i]+bar+s[i:]
    # o fim vai logo antes do rodapé da página
    m=re.search(r"\n\s*<footer[ >]", s); i=m.start()+1; s=s[:i]+end+s[i:]
    open(p,"w").write(s)

for path,cur,_ in LAB:
    apply(path, lab_bar(cur), lab_end(cur), "max(20px, env(safe-area-inset-top, 0px))" if "amigo" in path else "24px")
for path,cur,_,items,text,subj in SOL:
    apply(path, sol_bar(cur), sol_end(items,text,subj), "24px")
print("ok")
