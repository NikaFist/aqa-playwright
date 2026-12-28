// Таблица маршрутов gateway: какой адрес в какой сервис отправить.
// Это главное, что нужно знать тестировщику, чтобы понять, «чей» запрос упал:
// открыла в DevTools → Network запрос /api/studies/5 → по таблице видно, что его обработал cardio.
//
// auth: true — gateway сам проверит токен и не пустит без входа (401), сервис даже не узнает о запросе.
// rewrite — поменять начало адреса (например, /api/test/kafka/messages → /test/messages у брокера).
import type { ServiceName } from "../../shared/config.ts";

export type Route = { match: string | RegExp; service: ServiceName; auth?: boolean; rewrite?: string };

export const ROUTES: Route[] = [
  // Оплата — это адреса «внутри» записей, но обслуживает их сервис payments. Поэтому правило стоит ПЕРВЫМ
  { match: /^\/api\/appointments\/\d+\/(pay|payment)$/, service: "payments", auth: true },
  { match: "/api/webhooks", service: "payments" },               // вебхуки PayDemo: без входа, у них своя подпись

  { match: "/api/auth", service: "auth" },                       // вход, регистрация, 2FA, MedID, /me
  { match: "/api/profile", service: "auth", auth: true },
  { match: "/api/admin/users", service: "auth", auth: true },
  { match: "/oauth", service: "auth" },                          // страница провайдера MedID
  { match: "/uploads", service: "auth" },                        // аватары

  { match: "/api/doctors", service: "clinic" },                  // каталог целителей — без входа
  { match: "/api/appointments", service: "clinic", auth: true },

  { match: "/api/studies", service: "cardio", auth: true },
  { match: "/api/patients", service: "cardio", auth: true },
  { match: "/api/devices", service: "cardio", auth: true },
  { match: "/api/audit", service: "cardio", auth: true },
  { match: "/api/dashboard", service: "cardio", auth: true },

  { match: "/api/notifications", service: "notifications", auth: true },
  { match: "/api/admin/integrations", service: "notifications", auth: true },
  // /api/ws (WebSocket) тоже уходит в notifications — см. proxy.ts

  { match: "/api/assistant", service: "assistant", auth: true },

  // «Чужие» сервисы-заглушки
  { match: "/mail", service: "external" },                       // почта MedMail
  { match: "/ext/sms", service: "external" },                    // SMS-шлюз

  // Тестовое API, которое живёт в сервисах
  { match: "/api/test/login-as", service: "auth" },
  { match: "/api/test/studies", service: "cardio" },
  { match: "/api/test/jobs", service: "notifications" },
  { match: "/api/test/kafka/messages", service: "broker", rewrite: "/test/messages" },
  { match: "/api/test/kafka/publish", service: "broker", rewrite: "/test/publish-inbound" },
  { match: "/api/test/broker/groups", service: "broker", rewrite: "/groups" },
  { match: "/events", service: "broker", rewrite: "" },           // страница событий брокера
];

// Найти маршрут для адреса. Возвращает сервис и адрес, который получит сервис
export function findRoute(path: string): { route: Route; targetPath: (url: string) => string } | null {
  for (const route of ROUTES) {
    if (typeof route.match === "string") {
      if (path === route.match || path.startsWith(route.match + "/")) {
        const prefix = route.match;
        return {
          route, targetPath: url => {
            if (route.rewrite === undefined) return url;
            const t = route.rewrite + url.slice(prefix.length);
            return t.startsWith("/") ? t : "/" + t;
          },
        };
      }
    } else if (route.match.test(path)) {
      return { route, targetPath: url => url };
    }
  }
  return null;
}
