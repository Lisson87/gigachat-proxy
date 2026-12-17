# GigaChat в MiniMax Code (провайдер cloud.ru / foundation-models.api.cloud.ru)

Рабочая настройка BYOK-модели GigaChat-4-708B-A41 в MiniMax Code (MCode) на Windows.
Покрывает: конфиг провайдера, прокси-фикс для инструментов агента и автозапуск прокси.

## Зачем это

GigaChat-4 компилирует поля `pattern` из JSON Schema инструментов через xgrammar,
который **не поддерживает lookahead/lookbehind** ((?=…), (?!…), (?<=…), (?<!…), обратные ссылки).
Один инструмент с такой регекс-схемой валит весь запрос:

```
HTTP 422 INVALID_PARAMS: Invalid response format or function schema:
xgrammar … Regex parsing error at position 5: Lookahead is not supported yet.
```

В схеме встроенного инструмента MCode `miniapp` поле `path` содержит
`^/(?!/)(?:…)*(?![\s\S])` — lookahead ровно на позиции 5.

Прокси из этого репозитория вырезает неподдерживаемые `pattern` из схем инструментов
и пересылает запрос в cloud.ru (стриминг сохраняется). Ключ и endpoint не трогает.

## Состав

- `gigachat-proxy.mjs` — локальный прокси (Node.js), порт 8799.
- `config.example.yaml` — фрагмент конфига MCode для блока `provider.cloud`, без ключа.
- `README.md` — этот файл.

## Установка

1. Node.js должен быть в PATH (проверка: `node --version`). Требуется Node 18+ (используется `fetch`).
2. Скопируйте `gigachat-proxy.mjs` в постоянное место, например `F:\Projects\Minimax\Work\gigachat-proxy.mjs`.
3. Вставьте ваш ключ API в `config.yaml` (см. ниже) — сам файл в репозиторий не кладите.

## Конфигурация провайдера

В `C:\Users\<вы>\.minimax\config.yaml` в блоке `provider:`:

```yaml
provider:
  minimax: ...
  cloud:
    name: cloud
    kind: custom
    enabled: true
    api: openai-completions
    options:
      baseURL: http://127.0.0.1:8799/v1
      authMode: api-key
      apiKey: <ваш ключ от cloud.ru>   # должен быть в .gitignore, сюда не попадать
    models:
      GigaChat/GigaChat-4-708B-A41:
        name: GigaChat/GigaChat-4-708B-A41
        configuration_source: discovered
        enabled: true
        attachment: false
        modalities:
          input: [text]
          output: [text]
        limit:
          context: 1000000
          output: 64000
```

Прямой endpoint (без прокси) не работает с инструментами агента из-за xgrammar:
`baseURL: https://foundation-models.api.cloud.ru/v1` — только ответ 422.

## Запуск прокси вручную

```powershell
node F:\Projects\Minimax\Work\gigachat-proxy.mjs
```

Порт меняется переменной окружения `GIGACHAT_PROXY_PORT` (по умолчанию 8799), upstream —
`GIGACHAT_UPSTREAM` (по умолчанию `https://foundation-models.api.cloud.ru`).

## Автозапуск (Windows)

Запись в реестре текущего пользователя (работает, когда папка Startup защищена правами):

```powershell
$cmdline = '"C:\Program Files\nodejs\node.exe" "F:\Projects\Minimax\Work\gigachat-proxy.mjs"'
reg add 'HKCU\Software\Microsoft\Windows\CurrentVersion\Run' /v MCodeGigaChatProxy /t REG_SZ /d $cmdline /f
```

Проверка, что слушатель поднят:

```powershell
Get-NetTCPConnection -LocalPort 8799 -State Listen
```

## Проверка работоспособности

Простой запрос со схемой-инструментом, содержащей lookahead, через прокси должен вернуть HTTP 200
(без прокси тот же запрос даёт 422).

## Ограничения и замечания

- Классический endpoint `api.gigachat.ru` с этой машины недоступен (TLS-ошибка при рукопожатии) —
  работает только `foundation-models.api.cloud.ru`.
- У ключа встречаются HTTP 429 Too Many Requests (лимиты AI Foundation). MCode ретраит, но ответы
  могут приходить с задержкой.
- В каталоге ключа модель `GigaChat-4-708B-A41` идёт с нулевой ценой токенов;
  `GigaChat-4-37B-A3` платный (45.01 вход / 185.06 выход за млн).
- В этом же каталоге доступны MiniMax-M3, GPT-6.1-sol, Claude Opus 5.5, Qwen 3.8, Gemini 3.8 Pro и др. —
  добавляются в `models:` по образцу.


## Отказоустойчивость (локальная правка)

Прокси `gigachat-proxy.mjs` в этой ветке — crash-hardened версия: обработчики ошибок на потоке ответа, `uncaughtException`/`unhandledRejection`, watchdog простоя потока (`GIGACHAT_IDLE_TIMEOUT`, по умолчанию 600000 мс) и корректный расчёт пути логов через `fileURLToPath` на Windows. Обрыв upstream роняет только один ответ (клиент получает 502), сам процесс не падает.

`gigachat-proxy-supervisor.ps1` — цикл-супервизор: перезапускает прокси через 3 с после любого выхода (в т.ч. краша). Логи: `proxy-logs\proxy.log` (прокси), `stdout.log`/`stderr.log`, `supervisor.log`.

Автозапуск (HKCU Run, `MCodeGigaChatProxy`) в этой установке указывает на супервизор:

```powershell
powershell.exe -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\Users\lisso\.minimax\tools\gigachat-proxy\gigachat-proxy-supervisor.ps1"
```

Откат к исходному файлу репозитория: `git checkout -- gigachat-proxy.mjs`; удалить супервизор и запись автозапуска:

```powershell
reg delete 'HKCU\Software\Microsoft\Windows\CurrentVersion\Run' /v MCodeGigaChatProxy /f
```

## Откат

Вернуть прямое подключение: в `config.yaml` заменить baseURL обратно на
`https://foundation-models.api.cloud.ru/v1` — после этого 422 на запросах с инструментами вернётся.
