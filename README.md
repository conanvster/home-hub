# 🏠 home-hub

Домашній дашборд. Централізована система управління будинком.

## Модулі

- **GPS трекінг** — відстеження авто в реальному часі + історія
- **Home Assistant** — інтеграція (локально) *(майбутнє)*
- **Фото / файли** — локальне сховище *(майбутнє)*
- **Бекапи** *(майбутнє)*
- **💪 Форма** — програма тренувань (план дня з повторами з тестів), журнал, показники й самопочуття,
  прогрес до цілей, бібліотека вправ, інтервальний таймер; `/fitness` у хмарі, `/api/fitness`,
  інструменти AI-агента `fitness_read` / `fitness_set_plan` / `fitness_set_coach_note`.
  Програма фази 1 — `cloud/server/src/fitness/program.js` (джерело — хаб знань, `private/inbox/2026-12-22-…`)

## Архітектура

```
[GPS Трекер] ──TCP──▶ [cloud/] Digital Ocean (mytracking.com.ua)
                          ├── TCP listener (порт 8090)
                          ├── REST API (Express)
                          ├── MongoDB
                          └── Веб-інтерфейс (React + Vite + Leaflet)

[local/] Домашній сервер
    └── Sync (кожну годину пулить нові дані з хмари)
```

## Структура

```
home-hub/
├── cloud/
│   ├── server/   ← Node.js бекенд (DO)
│   └── web/      ← React фронтенд (DO)
└── local/        ← sync сервіс (домашній сервер)
```

Мобільний застосунок (React Native, Expo) винесено в окремий репозиторій:
[home-hub-mobile](https://github.com/conanvster/home-hub-mobile).

## Стек

| Частина     | Технологія                              |
|-------------|-----------------------------------------|
| Backend     | Node.js + Express + MongoDB (Mongoose)  |
| Frontend    | React + Vite + Tailwind CSS + Leaflet   |
| Auth        | JWT                                     |
| Real-time   | WebSocket (Socket.io)                   |
| Sync        | Cron (node-cron) + REST API             |

## Етапи розробки

- [ ] **Етап 1** — GPS трекінг (cloud + local sync)
- [ ] **Етап 2** — Home Assistant інтеграція
- [ ] **Етап 3** — Фото / файлове сховище
- [ ] **Етап 4** — Мультикористувач (батьки)
