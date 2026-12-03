# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 Jeroen van de Graaf
#
# Aplica às páginas o design de Gabriel (LucentVote): estilo «papel» do painel do administrador
# e estilo «vidro» da tela do eleitor, só tema claro. Reescreve três coisas em cada página e pode rodar de novo:
#   1. o bloco :root (paleta, tipos e @font-face), entre /* STYLE-ROOT-BEGIN */ e /* STYLE-ROOT-END */;
#   2. as regras do design, entre /* STYLE-BEGIN */ e /* STYLE-END */, logo antes de </style>
#      (depois da moldura de tools/apply-frames.py, para prevalecer);
#   3. o fundo (grade e fórmulas da página), entre <!-- STYLE-BG --> e <!-- /STYLE-BG -->, logo depois de <body>;
#   e o ícone da aba (o hexágono do logotipo).
# Uso: python3 tools/apply-style.py   (rode depois de tools/apply-frames.py)
import os, re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..") + "/"

FONTS = [
    ("Libre Baskerville", "normal", "400", "libre-baskerville-latin-400-normal"),
    ("Libre Baskerville", "italic", "400", "libre-baskerville-latin-400-italic"),
    ("Libre Baskerville", "normal", "700", "libre-baskerville-latin-700-normal"),
    ("Space Grotesk", "normal", "400", "space-grotesk-latin-400-normal"),
    ("Space Grotesk", "normal", "600", "space-grotesk-latin-600-normal"),
    ("Space Grotesk", "normal", "700 900", "space-grotesk-latin-700-normal"),
    ("Fira Code", "normal", "400", "fira-code-latin-400-normal"),
    ("Fira Code", "normal", "600 900", "fira-code-latin-600-normal"),
    ("Inter", "normal", "400", "inter-latin-400-normal"),
    ("Inter", "normal", "500 600", "inter-latin-600-normal"),
    ("Inter", "normal", "700 900", "inter-latin-800-normal"),
]
FONT_CSS = "".join(
    f'@font-face {{ font-family: "{fam}"; font-style: {st}; font-weight: {w}; font-display: swap; src: url(/fonts/{f}.woff2) format("woff2"); }}\n'
    for fam, st, w, f in FONTS)

# Paleta comum. Os nomes são os que as páginas já usam; cada página pode acrescentar os seus (EXTRA).
BASE_VARS = {
    "--bg": "#fdfaf5", "--surface": "#ffffff", "--sunk": "#f6f2ea", "--field": "#fafafa",
    "--ink": "#2a2825", "--text": "#3a3631", "--muted": "#6d655c", "--line": "#e0dcd4", "--line-soft": "#eeeeee",
    "--accent": "#8b7355", "--accent-dark": "#5a4a35", "--accent-text": "#7a6650", "--accent-ink": "#ffffff",
    "--accent-soft": "rgba(139, 115, 85, 0.10)", "--shadow": "#efebe2",
    "--ok": "#4a7a55", "--ok-soft": "rgba(80, 140, 90, 0.08)", "--warn": "#8a5a14", "--warn-soft": "#fbf3e4",
    "--bad": "#c03030", "--bad-soft": "#fdecec",
    "--display": '"Libre Baskerville", Georgia, "Times New Roman", serif',
    "--body": '"Space Grotesk", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    "--mono": '"Fira Code", ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    "--glass": '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
}
EXTRA = {
    "segredo": {"--pine": "#4a7a55", "--pine-soft": "rgba(80, 140, 90, 0.08)"},
    "amigo": {"--font": "var(--body)", "--pine": "#4a7a55", "--pine-ink": "#ffffff", "--pine-soft": "rgba(80, 140, 90, 0.08)",
              "--berry": "#c03030", "--berry-soft": "#fdecec"},
    "votacao": {"--amber": "#8b7355", "--band-a": "#f6f2ea", "--band-b": "#fbf3e4"},
    "home": {"--pine": "#2a2825", "--pine-ink": "#ffffff", "--blue": "#5a4a35",
             "--lab": "#f6f2ea", "--lab-card": "#ffffff", "--lab-line": "#e0dcd4", "--lab-ink": "#2a2825",
             "--lab-muted": "#6d655c", "--lab-accent": "#8b7355"},
}

def root_css(key):
    v = dict(BASE_VARS); v.update(EXTRA.get(key, {}))
    body = "\n".join(f"  {k}: {val};" for k, val in v.items())
    return ("/* STYLE-ROOT-BEGIN (design de Gabriel: paleta, tipos; só tema claro; gerado por tools/apply-style.py) */\n"
            ":root {\n" + body + "\n  color-scheme: light;\n}\n" + FONT_CSS + "/* STYLE-ROOT-END */\n")

# Regras do estilo «papel» (painel do administrador). Cobre as classes que as páginas têm em comum.
PAPER = r'''
body { background: var(--bg); color: var(--ink); font-family: var(--body); position: relative; overflow-x: hidden; }
.pbg { position: fixed; inset: 0; pointer-events: none; z-index: 0; overflow: hidden; }
.pbg-grid { position: absolute; inset: 0; background-image: radial-gradient(#e5e0d8 1px, transparent 1px); background-size: 40px 40px; opacity: .75; }
.pbg-vig { position: absolute; inset: 0; background: radial-gradient(circle at 20% 10%, rgba(139,115,85,.10), transparent 55%), radial-gradient(circle at 80% 85%, rgba(42,40,37,.08), transparent 60%); }
.pbg-glow { position: absolute; width: 520px; height: 520px; border-radius: 999px; filter: blur(90px); opacity: .22; }
.pbg-glow.g1 { left: -220px; top: -220px; background: #8b7355; } .pbg-glow.g2 { right: -240px; bottom: -260px; background: #2a2825; }
.pfm { position: absolute; color: #7a6650; opacity: .16; font: italic 400 clamp(1.25rem, 1vw + .9rem, 2.2rem)/1.18 var(--display); letter-spacing: .01em; max-width: min(560px, 44vw); user-select: none; }
.pfm.f1 { top: 46%; left: 3%; transform: rotate(-.4deg); } .pfm.f2 { top: 60%; right: 3%; text-align: right; transform: rotate(.3deg); }
.pfm.f3 { bottom: 16%; left: 4%; transform: rotate(-.3deg); } .pfm.f4 { bottom: 5%; right: 3%; text-align: right; transform: rotate(.3deg); opacity: .14; }
body > :not(.pbg):not(dialog) { position: relative; z-index: 1; }
body > .wrap { gap: 36px; }
#themeBtn { display: none; }
.kicker, header .fam > span { font: 700 .65rem var(--mono); letter-spacing: .08em; text-transform: uppercase; color: var(--accent-text); }
h1 { font-family: var(--display); font-weight: 400; letter-spacing: 0; line-height: 1.05; }
h1 span { color: var(--accent); font-style: italic; }
h2 { font-family: var(--display); font-weight: 400; letter-spacing: 0; }
h3 { font-family: var(--display); font-weight: 700; letter-spacing: 0; }
.lead, header p { color: var(--muted); }
.theme, header .fam a.lang { font: 800 13px var(--body); letter-spacing: .02em; border: 1px solid var(--line); border-radius: 0; background: transparent; color: var(--ink); padding: 12px 16px; text-decoration: none; }
.theme:hover, header .fam a.lang:hover { border-color: var(--accent); color: var(--accent); }
.danger { background: var(--surface); border: 1px solid var(--line); border-left: 4px solid var(--warn); border-radius: 0; box-shadow: 12px 12px 0 var(--shadow); padding: 18px 22px; }
.danger > div > b { font-family: var(--display); }
.panel, .card, .box, .banner { border: 1px solid var(--line); border-radius: 0; box-shadow: 20px 20px 0 var(--shadow); background: var(--surface); }
.panel, .card { padding: 40px 44px; }
.tabs { gap: 10px; }
.tab, .tabs button { font: 800 14px var(--body); letter-spacing: .02em; padding: 14px 18px; border: 1px solid var(--line); border-radius: 0; background: var(--surface); color: var(--ink); }
.tab:hover, .tabs button:hover { border-color: var(--accent); color: var(--accent); }
.tab[aria-selected="true"], .tabs button[aria-selected="true"] { background: var(--ink); color: #fff; border: 1px solid var(--ink); }
.f > span, label.f { font-family: var(--body); }
.f > span { font-weight: 800; font-size: .7rem; line-height: 1.5; text-transform: uppercase; letter-spacing: .08em; color: var(--accent-text); }
.f > span small { font: 400 .7rem var(--mono); text-transform: none; letter-spacing: 0; color: #9a9083; margin-left: 6px; }
input[type=text], input[type=date], input[type=number], input[type=email], input[type=tel], input[type=search], input[type=url], textarea, select {
  border-radius: 0; border: 1px solid var(--line-soft); background: var(--field); color: var(--ink); outline: none; }
input[type=text], input[type=date], input[type=number], input[type=email], textarea { padding: 13px 14px; }
input:focus, textarea:focus, select:focus { border-color: var(--accent); }
.btn, a.btn, label.btn, button.btn, .ctl.btn { font-family: var(--body); font-weight: 800; letter-spacing: .02em; border-radius: 0; border: 1px solid var(--line); background: transparent; color: var(--ink); }
.btn:not(.small) { padding: 13px 18px; }
.btn:hover:not(:disabled), a.btn:hover { border-color: var(--accent); color: var(--accent); }
.btn.primary, a.btn.primary, button.btn.primary, button.primary { background: var(--ink); border-color: var(--ink); color: #fff; letter-spacing: .04em; border-radius: 0; }
.btn.primary:hover:not(:disabled), button.primary:hover:not(:disabled) { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn.small { padding: 9px 13px; }
.btn.danger-btn { color: var(--bad); border-color: var(--bad); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
input[type=radio], input[type=checkbox] { accent-color: var(--accent); }
.radios label, .modeopt, .choice { border-radius: 0; border-color: var(--line-soft); background: var(--field); }
.radios label:has(input:checked), .modeopt:has(input:checked), .choice:has(input:checked) { border-color: var(--accent); background: var(--accent-soft); }
.msg, .import, .linkbox, .secret, .word, pre, code, .hash, .step, .ctl, .side, .flow .stepline, .src, .partner, .svc, .sol, .card-contact, .labcards a { border-radius: 0; }
.linkbox, .secret, .word { background: var(--field); border-color: var(--line-soft); }
.pill, .chip, .tag, .example { border-radius: 0; font-family: var(--mono); }
.meter-bar, .meter-bar i, .bar, .progress, .progress i { border-radius: 0; }
table th { font-family: var(--body); }
details.scope, details.panel { border-left-width: 1px; }
details.scope summary::before { color: var(--accent); }
a { color: var(--accent-dark); }
dialog { border: 1px solid var(--line); border-radius: 0; box-shadow: 20px 20px 0 var(--shadow), 0 30px 80px rgba(0,0,0,.25); }
dialog::backdrop { background: rgba(42, 40, 37, .45); }
footer { color: var(--muted); }
@media (max-width: 700px) {
  .panel, .card { padding: 24px 18px; box-shadow: 10px 10px 0 var(--shadow); }
  .box, .banner, .danger { box-shadow: 10px 10px 0 var(--shadow); }
  .tab, .tabs button { flex: 1 1 auto; padding: 12px; }
  body > .wrap { gap: 30px; }
  .pfm { display: none; }
}
'''

# Estilo «vidro» (tela do eleitor), para as vistas de quem participa. SEL é o seletor da vista.
# page=False: só os elementos dentro de SEL (por exemplo, a prévia da cédula num celular desenhado na página
# do organizador), sem mudar o fundo da página.
def glass(sel, page=True):
    on = f"body:has({sel}:not([hidden]))"
    return (f'''
{on} {{ background: #f6efe6; color: #1f1d1a; font-family: var(--glass); }}
{on} .pbg-grid {{ background-image: linear-gradient(to right, rgba(120,100,75,.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(120,100,75,.07) 1px, transparent 1px); background-size: 64px 64px; opacity: .55; }}
{on} .pbg-vig {{ inset: -40px; background: radial-gradient(closest-side, rgba(0,0,0,.02), rgba(0,0,0,.22)); opacity: .35; }}
{on} .pbg-glow {{ filter: blur(42px); background: rgba(210,170,120,.7); }}
{on} .pbg-glow.g1 {{ left: -120px; top: -120px; }} {on} .pbg-glow.g2 {{ right: -140px; bottom: -140px; }}
{on} .pfm {{ color: #6f5c45; opacity: .18; }}
{on} .danger {{ border-radius: 16px; border: 1px solid rgba(139,115,85,.25); border-left: 4px solid var(--warn); background: rgba(253,250,245,.72); box-shadow: 0 18px 40px rgba(0,0,0,.08); }}''' if page else "\n") + f'''
{sel} .choice, {sel} h3 {{ font-family: var(--glass); }}
{sel} .panel, {sel} .card {{ border-radius: 22px; border: 1px solid rgba(139,115,85,.25); background: rgba(253,250,245,.72); box-shadow: 0 18px 40px rgba(0,0,0,.10); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); padding: 26px 26px 24px; }}
{sel} h2 {{ font-family: var(--glass); font-weight: 800; }}
{sel} .btn, {sel} button {{ border-radius: 16px; font-family: var(--glass); }}
{sel} .btn.primary, {sel} button.primary {{ border: none; color: #241f19; background: linear-gradient(180deg, #f3dfc7, #e8caa6); box-shadow: 0 10px 18px rgba(0,0,0,.10); }}
{sel} .btn.primary:hover:not(:disabled), {sel} button.primary:hover:not(:disabled) {{ background: linear-gradient(180deg, #f6e6d2, #ecd2b3); color: #241f19; }}
{sel} input[type=text], {sel} textarea {{ border-radius: 14px; border: 1px solid rgba(139,115,85,.22); background: rgba(255,255,255,.60); }}
{sel} .choice, {sel} .radios label {{ border-radius: 16px; border: 1px solid rgba(139,115,85,.22); background: rgba(255,255,255,.60); }}
{sel} .choice:has(input:checked), {sel} .radios label:has(input:checked), {sel} .choice[aria-pressed="true"] {{ border-color: rgba(74,122,85,.75); background: rgba(74,122,85,.14); box-shadow: 0 0 0 2px rgba(74,122,85,.25); color: #1f3a27; }}
{sel} input[type=radio], {sel} input[type=checkbox] {{ accent-color: #4a7a55; }}
{sel} .msg, {sel} .pill {{ border-radius: 12px; }}
@media (max-width: 600px) {{ {sel} .panel, {sel} .card {{ padding: 18px 16px 16px; }} }}
'''

FAVICON = ("<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E"
           "%3Crect width='100' height='100' rx='18' fill='%23fdfaf5'/%3E%3Cg fill='none' stroke='%232a2825' stroke-width='6' "
           "stroke-linejoin='round'%3E%3Cpath d='M50 9 L87 29 L87 71 L50 91 L13 71 L13 29 Z'/%3E%3Cpath d='M50 9 L50 91 M13 29 "
           "L87 71 M87 29 L13 71' stroke='%238b7355' stroke-width='4'/%3E%3C/g%3E%3C/svg%3E\">")

# Página: (arquivo, chave da paleta, fórmulas do fundo, vistas em «vidro», regras próprias)
PAGES = [
    ("encrypt/index.html", "encrypt",
     ["k = Argon2id(φ, id)", "(ek, dk) = KeyGen(k)", "(K, c) = Encaps(ek)", "AES-256-GCM<sub>K</sub>(m)"], [], """
.wrap { max-width: 980px; }
#cNew, #cOld, #cFree { display: grid; gap: 14px; }
.tabs + .panel { margin-top: -18px; }
@media (max-width: 700px) { .tabs + .panel { margin-top: -26px; } }
.fp { font-weight: 600; }
.who { font-family: var(--display); font-weight: 400; }
"""),
    ("segredo/index.html", "segredo",
     ["f(x) = s + a<sub>1</sub>x + … + a<sub>k−1</sub>x<sup>k−1</sup>", "s = f(0)", "GF(2<sup>8</sup>)", "s = Σ λ<sub>i</sub> f(x<sub>i</sub>)"], [], ""),
    ("amigo-oculto/index.html", "amigo",
     ["π ∈ S<sub>n</sub>", "π(i) ≠ i", "AES-GCM<sub>k<sub>i</sub></sub>(π(i))", "k<sub>i</sub> ∈ {0,1}<sup>128</sup>"], ["#revealView"], """
body > .wrap { max-width: 760px; }
h2 { font-size: 1.35rem; }
button.toggle[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); }
#revealView .handover { background: rgba(139,115,85,.12); color: #5a4a35; border-radius: 14px; }
#revealView .hold { background: linear-gradient(180deg, #f3dfc7, #e8caa6); color: #241f19; border: none; box-shadow: 0 10px 18px rgba(0,0,0,.10); }
#revealView .secret { background: transparent; border: 0; border-radius: 14px; }
"""),
    ("votacao/index.html", "votacao",
     ["C = (r·G, v·G + r·H)", "Σ<sub>i</sub> C<sub>i</sub>", "v ∈ {0, 1}", "log<sub>G</sub> A = log<sub>H</sub> B"], ["#viewJoin", "#viewVoter"], ""),
    ("votacao-ng/index.html", "votacao",
     ["c = r·α + Σ<sub>j</sub> m<sup>j</sup>·β<sub>j</sub>", "C<sub>j</sub> = m·C<sub>j−1</sub> + t<sub>j</sub>·h", "P<sub>j</sub> = Σ<sub>i</sub> m<sub>i</sub><sup>j</sup>", "Σ<sub>i</sub> c<sub>i</sub> = r⁺·α + Σ<sub>j</sub> P<sub>j</sub>·β<sub>j</sub>"], ["#viewVoter", ("#ngPhone", False)], """
/* Criar a eleição: o fluxo do administrador de Gabriel (AdminFlow): início, passos e a prévia no celular */
body.wz-wide > .wrap { max-width: 1240px; }
.wz-tag { font: 700 .65rem var(--mono); letter-spacing: .08em; color: var(--accent); display: inline-block; }
.wz-subtle { color: var(--muted); margin: 0; line-height: 1.6; font-size: 1.02rem; max-width: 62ch; }
.panel.wz-welcome { padding: 72px 70px; gap: 18px; }
.wz-hero { font: 700 3rem/1.05 var(--display); margin: 0; }
.wz-grid { display: flex; gap: 56px; align-items: flex-start; }
.panel.wz-card { flex: 1.1; min-width: 0; padding: 48px; gap: 18px; }
.wz-title { font: 700 2.2rem/1.1 var(--display); margin: 0; }
.wz-steps { list-style: none; margin: 4px 0 6px; padding: 0; display: flex; flex-wrap: wrap; gap: 8px 20px; border-bottom: 1px solid var(--line-soft); font: 700 .65rem var(--mono); letter-spacing: .08em; text-transform: uppercase; color: #b0a89c; }
.wz-steps li { padding-bottom: 8px; border-bottom: 2px solid transparent; margin-bottom: -1px; }
.wz-steps li span { margin-right: 3px; }
.wz-steps li.done { color: var(--accent); cursor: pointer; } .wz-steps li.done span::after { content: " ✓"; }
.wz-steps li[aria-current="step"] { color: var(--ink); border-color: var(--accent); }
.wz-step { display: grid; gap: 22px; }
.wz-races { display: grid; gap: 18px; }
.wz-race { border: 1px solid var(--line-soft); background: var(--surface); padding: 22px; display: grid; gap: 20px; }
.wz-race-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.wz-race-head b { font: 400 1.25rem var(--display); }
.wz-field-row { display: flex; justify-content: space-between; align-items: baseline; }
.wz-field-row > span:first-child { font-weight: 800; font-size: .7rem; line-height: 1.5; text-transform: uppercase; letter-spacing: .08em; color: var(--accent-text); }
.wz-hint { font: .7rem var(--mono); color: #b0a89c; }
.wz-options { display: grid; gap: 12px; }
.wz-opt-row { display: flex; align-items: center; gap: 14px; }
.wz-opt-row input { flex: 1; min-width: 0; }
.wz-badge { width: 28px; flex: none; font: italic 400 1.35rem var(--display); color: var(--accent); }
.wz-icon { flex: none; width: 40px; height: 40px; border: 1px solid var(--line-soft); background: var(--surface); color: var(--muted); border-radius: 10px; font-weight: 900; cursor: pointer; }
.wz-icon:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); } .wz-icon:disabled { opacity: .35; cursor: not-allowed; }
.wz-link { justify-self: start; border: 0; background: transparent; padding: 0; font: 800 14px var(--body); color: var(--ink); cursor: pointer; }
.wz-link:hover:not(:disabled) { color: var(--accent); } .wz-link:disabled { opacity: .4; cursor: not-allowed; }
.wz-toggles { border: 1px solid var(--line-soft); }
.wz-toggle-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding: 14px 16px; border-top: 1px solid var(--line-soft); }
.wz-toggles .wz-toggle-row:first-child { border-top: 0; }
.wz-step > .wz-toggle-row { border: 1px solid var(--line-soft); background: var(--field); }
.wz-toggle-title { font-weight: 900; } .wz-toggle-sub { color: var(--muted); font-size: .9rem; margin-top: 2px; line-height: 1.35; max-width: 52ch; }
.wz-switch { position: relative; flex: none; width: 48px; height: 28px; display: inline-block; cursor: pointer; }
.wz-switch input { position: absolute; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.wz-switch span { position: absolute; inset: 0; background: #eae7e1; border: 1px solid var(--line); border-radius: 999px; transition: .15s ease; pointer-events: none; }
.wz-switch span::before { content: ""; position: absolute; width: 22px; height: 22px; left: 3px; top: 50%; transform: translateY(-50%); background: #fff; border: 1px solid var(--line); border-radius: 999px; transition: .15s ease; }
.wz-switch input:checked + span { background: rgba(139,115,85,.25); border-color: var(--accent); }
.wz-switch input:checked + span::before { transform: translate(20px, -50%); border-color: var(--accent); }
.wz-switch input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 3px; }
.wz-soon { padding: 12px 14px; border-radius: 10px; background: rgba(139,115,85,.08); color: var(--accent-dark); font-size: .88rem; line-height: 1.45; }
.wz-actions { display: flex; gap: 14px; margin-top: 6px; }
.wz-actions .btn { padding: 18px 22px; }
.wz-review { display: grid; grid-template-columns: minmax(110px, 160px) 1fr; gap: 14px 20px; margin: 0; }
.wz-review dt { font-weight: 800; font-size: .7rem; text-transform: uppercase; letter-spacing: .08em; color: var(--accent-text); padding-top: 3px; }
.wz-review dd { margin: 0; } .wz-review ol { margin: 0; padding-left: 20px; display: grid; gap: 4px; }
.wz-preview { flex: 0 0 360px; position: sticky; top: 24px; }
.wz-phone { width: 360px; height: 720px; background: #0f0f10; border: 12px solid #1c1c1e; border-radius: 48px; box-shadow: 0 40px 100px -20px rgba(0,0,0,.30); overflow: hidden; display: flex; flex-direction: column; }
.wz-notch { width: 42%; height: 26px; background: rgba(255,255,255,.08); margin: 0 auto; border-radius: 0 0 15px 15px; flex: none; }
.wz-status { display: flex; justify-content: space-between; align-items: center; padding: 6px 18px; font: 600 .75rem var(--glass); color: rgba(255,255,255,.9); flex: none; }
.wz-icons svg { height: 10px; fill: currentColor; margin-left: 5px; }
.wz-screen { flex: 1; overflow-y: auto; scrollbar-width: none; padding: 14px 12px 18px; display: grid; gap: 14px; align-content: start; font: 15px/1.55 var(--glass); color: #1f1d1a;
  background-color: #f6efe6; background-image: linear-gradient(to right, rgba(120,100,75,.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(120,100,75,.07) 1px, transparent 1px); background-size: 64px 64px; }
.wz-screen::-webkit-scrollbar { display: none; }
#ngPhone .panel { padding: 18px 16px 16px; gap: 12px; box-shadow: 0 12px 26px rgba(0,0,0,.08); backdrop-filter: none; -webkit-backdrop-filter: none; } /* the blur would pick up the dark phone frame */
#ngPhone .question { font-size: 18px; }
.wz-homebar { height: 5px; width: 110px; background: rgba(255,255,255,.25); margin: 14px auto; border-radius: 999px; flex: none; }
.wz-cap { margin-top: 16px; max-width: 360px; }
@media (max-width: 1100px) {
  .wz-grid { flex-direction: column; gap: 40px; }
  .wz-preview { position: static; flex: none; align-self: center; }
}
@media (max-width: 700px) {
  .panel.wz-welcome { padding: 28px 22px; } .wz-hero { font-size: 1.8rem; }
  .panel.wz-card { padding: 22px 18px; } .wz-title { font-size: 1.6rem; }
  .wz-steps { gap: 6px 12px; }
  .wz-race { padding: 16px 14px; } .wz-opt-row { gap: 8px; }
  .wz-phone { width: 100%; max-width: 340px; height: 680px; }
  .wz-actions { flex-direction: column-reverse; gap: 10px; } .wz-actions .btn { width: 100%; justify-content: center; }
  .wz-review { grid-template-columns: 1fr; gap: 4px; } .wz-review dd { margin-bottom: 10px; }
}
"""),
    ("LucentSorteios.html", "sorteios",
     ["C = SHA-256(spec)", "seed = SHA-256(C ‖ beacon)", "r = SHA-256(seed ‖ j)", "i = r mod n"], [], ""),
    ("embaralhamento/index.html", "embaralhamento",
     ["C<sub>i</sub> = g<sup>v<sub>i</sub></sup> h<sup>r<sub>i</sub></sup>", "σ(i) = ρ(π(i))", "D<sub>σ(i)</sub> = C<sub>i</sub> · h<sup>Δ<sub>i</sub></sup>", "p = 2q + 1"], [], ""),
    ("cruzamento/index.html", "cruzamento",
     ["H(x) ∈ ristretto255", "k<sub>A</sub>·H(x)", "k<sub>B</sub>·(k<sub>A</sub>·H(x))", "A ∩ B"], [], ""),
    ("site/home.html", "home",
     ["k = Argon2id(φ, id)", "s = f(0)", "k<sub>A</sub>k<sub>B</sub>·H(x)", "r = SHA-256(seed ‖ j)"], [], """
.top { background: transparent; border-bottom: 0; }
.logo { display: inline-flex; align-items: center; gap: 15px; color: var(--ink); text-decoration: none; }
.logo svg { width: 30px; height: 30px; flex: none; }
.logo span.lm { display: block; font: 800 1rem/1 var(--body); letter-spacing: 4px; color: var(--ink); }
.logo span.ls { display: block; font: 700 .6rem/1 var(--body); letter-spacing: 1px; color: var(--accent); margin-top: 3px; }
.top nav a { font-weight: 600; } .top nav a:hover { color: var(--accent); }
.hero h1 { font-weight: 400; letter-spacing: 0; }
.hero .mono, .sol .mono, .labhead .mono { font: 700 .65rem var(--mono); letter-spacing: .08em; text-transform: uppercase; }
.sol { border-top: 3px solid var(--c); box-shadow: 20px 20px 0 var(--shadow); }
.sol h3 { font-weight: 400; }
.svc, .card-contact { box-shadow: 12px 12px 0 var(--shadow); }
.svc h3 { font-weight: 400; }
.how { background: rgba(255, 255, 255, .55); }
.labband { background: var(--lab); border-block: 1px solid var(--line); }
.labcards a { box-shadow: 10px 10px 0 var(--shadow); }
.labcards b { color: var(--lab-ink); font-weight: 400; }
.labhead h2 { color: var(--lab-ink); }
footer { background: transparent; }
@media (max-width: 700px) { .sol { box-shadow: 10px 10px 0 var(--shadow); } }
"""),
]

def bg(formulas):
    fm = "".join(f'\n  <div class="pfm f{i+1}">{t}</div>' for i, t in enumerate(formulas))
    return ('<!-- STYLE-BG -->\n<div class="pbg" aria-hidden="true"><div class="pbg-grid"></div><div class="pbg-vig"></div>'
            '<div class="pbg-glow g1"></div><div class="pbg-glow g2"></div>' + fm + '\n</div>\n<!-- /STYLE-BG -->\n')

def apply(path, key, formulas, glass_views, extra):
    p = ROOT + path; s = open(p, encoding="utf-8").read()
    # 1. :root, primeira vez: do primeiro ":root {" até o fim dos blocos do tema escuro
    if "STYLE-ROOT-BEGIN" in s:
        s = re.sub(r"/\* STYLE-ROOT-BEGIN.*?/\* STYLE-ROOT-END \*/\n", lambda m: root_css(key), s, flags=re.S)
    else:
        a = s.index(":root {")
        m = re.search(r":root\[data-theme=\"dark\"\] \{.*?\n\}\n", s[a:], flags=re.S)
        if m: b = a + m.end()
        else:  # sem bloco [data-theme] (amigo oculto): termina no fim do @media escuro
            m = re.search(r"@media \(prefers-color-scheme: dark\) \{.*?\n\}\n", s[a:], flags=re.S); b = a + m.end()
        s = s[:a] + root_css(key) + s[b:]
    # 2. regras
    s = re.sub(r"/\* STYLE-BEGIN.*?/\* STYLE-END \*/\n", "", s, flags=re.S)
    s = re.sub(r"/\* PAPER-BEGIN.*?/\* PAPER-END \*/\n", "", s, flags=re.S)  # do piloto
    rules = ("/* STYLE-BEGIN (design de Gabriel; gerado por tools/apply-style.py) */" + PAPER
             + "".join(glass(g) if isinstance(g, str) else glass(*g) for g in glass_views) + extra + "/* STYLE-END */\n")
    i = s.index("</style>"); s = s[:i] + rules + s[i:]
    # 3. fundo
    s = re.sub(r"<!-- STYLE-BG -->.*?<!-- /STYLE-BG -->\n", "", s, flags=re.S)
    s = re.sub(r'<div class="pbg" aria-hidden="true">.*?\n</div>\n', "", s, count=1, flags=re.S)  # do piloto
    i = s.index("<body>") + len("<body>\n"); s = s[:i] + bg(formulas) + s[i:]
    # ícone
    s = re.sub(r'<link rel="icon" href="data:image/svg\+xml,[^\n]*', lambda m: FAVICON, s, count=1)
    open(p, "w", encoding="utf-8").write(s)

for page in PAGES:
    apply(*page)
print("ok")
