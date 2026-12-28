// Сервис external — «чужие» сервисы-заглушки. На настоящем проекте это сервисы других компаний:
//   - MedMail — тестовая почта (как Mailpit): порт 4080, через gateway http://localhost:4000/mail
//   - SMS-шлюз: порт 4080, через gateway /ext/sms/api/…
//   - PayDemo — платёжный провайдер: свой порт 4001 (форма карты открывается в iframe прямо с него)
// Они хранят всё в памяти и НЕ сбрасываются через /api/test/reset — как настоящие чужие сервисы.
import { createService } from "../../shared/service.ts";
import { mailService } from "./mail.ts";
import { smsGateway } from "./sms.ts";
import { startPayDemo } from "./paydemo.ts";

const { app, start } = createService("external");
app.use("/mail", mailService);
app.use("/ext/sms", smsGateway);
start();
startPayDemo();
