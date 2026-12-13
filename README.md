# NEXO — Seu trabalho, mais conectado.

Assistente pessoal de produtividade e gestão comercial com **Nexo AI** integrado, sincronizado em tempo real entre computador e celular Android via **Supabase (Auth + PostgreSQL + RLS)** e pronto para hospedagem na **Vercel**.

---

## 1. Identidade Visual & Design System

* **Marca:** `NEXO` (nome curto PWA: `Nexo`) • **Slogan:** *"Seu trabalho, mais conectado."* • **Assistente:** `Nexo AI`
* **Paleta Oficial:**
  * Azul-marinho profundo: `#0B172A` (`#13233D` elevado / `#1E3354` borda)
  * Azul elétrico (destaque): `#2563EB` (`#1D4ED8` hover / `#EFF6FF` suave)
  * Superfícies claras aquecidas: `#F8F7F4` (canvas), `#FFFFFF` (cards), `#F3F2EE` (sutil), `#E5E4DE` (bordas)
  * Semânticas: `#15803D` (positivo), `#B45309` (atenção), `#DC2626` (alerta)
* **Tipografia:** `Plus Jakarta Sans` (títulos) e `Inter` (corpo, formulários e `tabular-nums`)
* **Arquivos:**
  * Tokens e componentes: [static/styles/design-system.css](static/styles/design-system.css) e [static/styles/app.css](static/styles/app.css)
  * Logotipo, símbolo, favicon e versões: `static/assets/brand/` (SVG e PNG)
  * Ícones PWA Android: `static/assets/icons/`
  * Ícones vetoriais estilo Lucide: [static/js/icons.js](static/js/icons.js)

---

## 2. Como Configurar Conta Única e Publicar na Vercel

1. **Conta única no Supabase:** no [Supabase Dashboard](https://supabase.com/dashboard), desative *Allow new users to sign up* em **Authentication** e crie seu usuário pessoal em **Authentication → Users → Add user** com **Auto Confirm User**.
2. **Publicar na Vercel:** envie o projeto para um repositório privado no GitHub e importe na [Vercel](https://vercel.com) (ou rode `npx vercel --prod`). O arquivo [vercel.json](vercel.json) já publica `static/` com HTTPS automático. Depois adicione a URL `https://seu-projeto.vercel.app` em **Authentication → URL Configuration → Site URL** no Supabase.
3. **Instalar no Android:** abra a URL HTTPS da Vercel no **Google Chrome**, entre com seu e-mail e senha e toque em **Mais → Instalar App** (ou `⋮ → Instalar aplicativo`).
4. **Uso local no computador:** execute `iniciar.bat` (ou `python app.py`) e acesse `http://127.0.0.1:8080`.

---

## 3. Testes Automatizados

```powershell
python -m unittest discover -s tests -v
```
