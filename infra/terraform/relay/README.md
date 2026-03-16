# Relay Infra (Terraform)

Cria infraestrutura minima para o relay com:
- SQS FIFO (opcionalmente com DLQ);
- DynamoDB para estado do relay (idempotencia, devices e inflight ack);
- politica IAM para o runtime do relay;
- anexo automatico da politica a uma role EC2 (opcional).

## Arquivos
- `versions.tf`: provider e versoes.
- `variables.tf`: entradas de configuracao.
- `main.tf`: recursos AWS.
- `outputs.tf`: saidas e mapa de env vars para o core.
- `terraform.tfvars.example`: exemplo de valores.

## Uso rapido
```bash
cd infra/terraform/relay
cp terraform.tfvars.example terraform.tfvars
terraform init
terraform plan
terraform apply
```

## Quando usar fila existente
Defina:
- `create_relay_queue = false`
- `existing_sqs_queue_arn = "..."`
- `existing_sqs_queue_url = "..."`

## Envs para o core (systemd)
Depois do apply, use os outputs:
```bash
terraform output relay_runtime_env
```

E aplique no serviço do relay:
- `LIFEHUB_RELAY_BACKEND=sqs-primary`
- `AWS_REGION`
- `LIFEHUB_RELAY_SQS_QUEUE_URL`
- `LIFEHUB_RELAY_DDB_TABLE`
- `LIFEHUB_RELAY_DDB_PK_ATTR`
- `LIFEHUB_RELAY_DDB_SK_ATTR`
