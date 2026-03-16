# Deploy do Relay na EC2 (systemd + Nginx + TLS)

Este guia coloca o relay em producao com:
- processo gerenciado por `systemd`;
- proxy HTTPS com `nginx`;
- estado persistido em disco;
- rotina de backup e restore.

## 1. Premissas
- EC2 Linux (Ubuntu 22.04 LTS ou similar).
- Dominio apontando para a instancia (exemplo: `relay.seudominio.com`).
- Security Group liberando:
  - `22/tcp` (SSH, idealmente restrito ao seu IP);
  - `80/tcp` (HTTP para desafio ACME);
  - `443/tcp` (HTTPS).
- O app sera executado localmente em `127.0.0.1:43123`.

## 2. Criar usuario e estrutura
```bash
sudo useradd --system --home /var/lib/lifehub-relay --shell /usr/sbin/nologin lifehub || true
sudo mkdir -p /opt/lifehub /var/lib/lifehub-relay /var/log/lifehub
sudo chown -R lifehub:lifehub /var/lib/lifehub-relay /var/log/lifehub
```

## 3. Subir binario do core
Copie o binario compilado para `/opt/lifehub/lifesync-core` e ajuste permissao:
```bash
sudo chmod 755 /opt/lifehub/lifesync-core
```

## 4. Configurar systemd
Crie `/etc/systemd/system/lifehub-relay.service`:

```ini
[Unit]
Description=LifeHub Relay Core
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=lifehub
Group=lifehub
WorkingDirectory=/var/lib/lifehub-relay
ExecStart=/opt/lifehub/lifesync-core
Environment=LIFEHUB_CORE_HOST=127.0.0.1
Environment=LIFEHUB_CORE_PORT=43123
Environment=LIFEHUB_CORE_DATA_DIR=/var/lib/lifehub-relay
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/lifehub-relay /var/log/lifehub

[Install]
WantedBy=multi-user.target
```

Ative o servico:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now lifehub-relay
sudo systemctl status lifehub-relay
```

Validacao local:
```bash
curl -s http://127.0.0.1:43123/health
```

## 5. Configurar Nginx reverse proxy
Instale:
```bash
sudo apt-get update
sudo apt-get install -y nginx certbot python3-certbot-nginx
```

Crie `/etc/nginx/sites-available/lifehub-relay`:

```nginx
server {
    listen 80;
    server_name relay.seudominio.com;

    location / {
        proxy_pass http://127.0.0.1:43123;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Ative:
```bash
sudo ln -sf /etc/nginx/sites-available/lifehub-relay /etc/nginx/sites-enabled/lifehub-relay
sudo nginx -t
sudo systemctl reload nginx
```

## 6. Emitir TLS (Let's Encrypt)
```bash
sudo certbot --nginx -d relay.seudominio.com
```

Teste renovacao:
```bash
sudo certbot renew --dry-run
```

## 7. Endpoints para smoke test
Com TLS ativo:
```bash
curl -s https://relay.seudominio.com/health
curl -s https://relay.seudominio.com/
```

Com relay token no header:
```bash
curl -s -H "X-LifeSync-Token: SEU_TOKEN" \
  "https://relay.seudominio.com/relay/sync/pull?deviceId=device-teste&limit=10"
```

## 8. Arquivos importantes para backup
Diretorio de dados: `/var/lib/lifehub-relay`

Arquivos criticos:
- `master.key`
- `lifehub.db`
- `sync-config.v1.json`
- `sync-relay-state.v1.json`
- `relay-state.v1.json`

## 9. Backup diario (exemplo simples)
Script `/usr/local/bin/lifehub-relay-backup.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

STAMP="$(date +%F-%H%M%S)"
SRC="/var/lib/lifehub-relay"
DST="/var/backups/lifehub-relay"

mkdir -p "$DST"
tar -czf "$DST/lifehub-relay-$STAMP.tar.gz" -C "$SRC" .
find "$DST" -type f -name "lifehub-relay-*.tar.gz" -mtime +14 -delete
```

Permissoes:
```bash
sudo chmod 700 /usr/local/bin/lifehub-relay-backup.sh
```

Cron diario (03:10):
```bash
echo '10 3 * * * root /usr/local/bin/lifehub-relay-backup.sh' | sudo tee /etc/cron.d/lifehub-relay-backup
```

## 10. Restore rapido
1. Pare o servico:
```bash
sudo systemctl stop lifehub-relay
```

2. Restaure backup:
```bash
sudo rm -rf /var/lib/lifehub-relay/*
sudo tar -xzf /var/backups/lifehub-relay/lifehub-relay-YYYY-MM-DD-HHMMSS.tar.gz -C /var/lib/lifehub-relay
sudo chown -R lifehub:lifehub /var/lib/lifehub-relay
```

3. Suba novamente:
```bash
sudo systemctl start lifehub-relay
sudo systemctl status lifehub-relay
```

## 11. Operacao do dia a dia
Logs:
```bash
sudo journalctl -u lifehub-relay -f
```

Reiniciar:
```bash
sudo systemctl restart lifehub-relay
```

Verificar cert:
```bash
sudo certbot certificates
```

## 12. Hardening recomendado
- Restringir SSH por IP no Security Group.
- Usar fail2ban.
- Ativar CloudWatch/monitoramento de disco e memoria.
- Fazer backup externo (S3) dos `.tar.gz`.
- Rodar relay em EC2 separada de outras cargas.
