# Antigravity Usage

Plugin do [Orca](https://github.com/stablyai/orca) que mostra a cota de uso do Antigravity:

- **Rodapé:** item `AG 67% 2h51m` ao lado do "Uso" nativo, com o % usado do grupo mais gasto e o tempo até o reset. A cor muda em 70% (amarelo) e 90% (vermelho). O tooltip lista todos os grupos.
- **Painel lateral direito:** um cartão por grupo de cota (barra de progresso, reset em horário local e lista de modelos) e o botão "Atualizar agora". Clicar no item do rodapé abre o painel.
- **Antigravity fechado:** mostra o último valor salvo, com o aviso de quando foi lido.

Atualiza a cada 2 minutos.

## De onde vêm os dados

O Antigravity (`agy`) roda um servidor local. O plugin lê `~/.gemini/antigravity*/daemon/hub_*.json`
(só de processos vivos) e consulta `GetUserStatus` em `http://127.0.0.1:<porta>`. Modelos com a mesma
fração restante e o mesmo horário de reset entram no mesmo grupo. Nada sai da sua máquina.

O token CSRF do daemon nunca é gravado em storage, log ou interface, e a resposta completa
(nome, e-mail) não é guardada: só plano, grupos, % e horários.

## Permissões

`trusted-worker` (roda um processo Node com o seu usuário, necessário para ler os arquivos do
daemon e chamar `127.0.0.1`) e `storage:own` (guardar o último valor visto).

## Instalar

```sh
orca plugin install https://github.com/MarciusMcflay/antigravity-usage
```

O Orca mostra as permissões e só liga o plugin depois da sua aprovação.

## Desenvolver

```sh
npm install
npx tsc -p .
orca plugin test .
orca plugin check .
orca plugin validate .
```
