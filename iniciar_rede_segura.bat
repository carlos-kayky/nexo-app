@echo off
cd /d "%~dp0"
echo ============================================================
echo   NEXO | Modo Rede Segura (com Autenticacao Ativa)
echo ============================================================
echo  * NUNCA abra a porta 8080 diretamente no roteador da internet.
echo  * Para acessar pelo celular Android com HTTPS e instalar o PWA:
echo    1) Use uma VPN privada com HTTPS automatico (ex: Tailscale Serve)
echo       comando: tailscale serve 8080
echo    2) Ou coloque atras de proxy reverso HTTPS (Caddy / Nginx).
echo  * Na primeira abertura sera solicitada a criacao de usuario e senha.
echo ============================================================
set HOST=0.0.0.0
set REQUIRE_AUTH=1
python app.py
pause
