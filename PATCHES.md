# Локальные изменения относительно https://github.com/Lisson87/gigachat-proxy

Файл gigachat-proxy.mjs заменён на crash-hardened версию:
1. Обработчики ошибок на потоке ответа (Readable) и на res - upstream-обрыв больше не роняет процесс (была причина network error: UND_ERR_BODY_TIMEOUT -> unhandled error -> падение Node).
2. process.on(uncaughtException / unhandledRejection) - процесс не завершается на непойманных ошибках.
3. Watchdog простоя потока: GIGACHAT_IDLE_TIMEOUT (по умолчанию 600000 мс).
4. LOG_DIR считается через fileURLToPath (на Windows import.meta.url.pathname ломал путь).

Добавлен gigachat-proxy-supervisor.ps1 - цикл, который перезапускает прокси при выходе.
В реестре (HKCU\...\Run) параметр MCodeGigaChatProxy теперь указывает на супервизор:
powershell.exe -WindowStyle Hidden -ExecutionPolicy Bypass -File C:\Users\lisso\.minimax\tools\gigachat-proxy\gigachat-proxy-supervisor.ps1

Откат к исходному файлу репозитория: git checkout -- gigachat-proxy.mjs в клоне репозитория.
