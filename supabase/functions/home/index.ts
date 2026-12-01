const SITE = 'https://kartonden123.github.io/Dark-Buy/';

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dark Buy — школьная площадка заказов</title>
<style>
body{font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;background:#0a0a0c;color:#f4f4f5;margin:0;padding:40px 20px;line-height:1.6}
main{max-width:640px;margin:0 auto}
h1{font-size:26px;letter-spacing:-.02em}
h2{font-size:17px;margin-top:32px;color:#d4d4d8}
p,li{color:#a1a1aa;font-size:15px}
a{color:#f4f4f5}
.card{background:#141416;border:1px solid #26262b;border-radius:16px;padding:24px;margin-top:16px}
</style></head><body><main>
<h1>Dark Buy</h1>
<p>Закрытая площадка заказов и подработок внутри школы: ученики заказывают и выполняют мелкие легальные услуги (принести воду или снек, помощь с учёбой, передача предметов). Общение — только под никнеймами.</p>
<div class="card">
<h2>Вход через Google</h2>
<p>Google-аккаунт используется только для входа и защиты от фейков. Мы не публикуем твоё имя и почту: внутри площадки все видят только никнейм. Email хранится у провайдера авторизации (Supabase) и не передаётся третьим лицам.</p>
<p><a href="${SITE}">Открыть Dark Buy →</a></p>
</div>
<div class="card">
<h2>Политика конфиденциальности</h2>
<p>1. Мы собираем: email (для входа через Google), никнейм, класс, содержимое заказов и чатов внутри площадки.</p>
<p>2. Мы не собираем: реальные имена, телефоны, платёжные данные. Пополнение баланса обрабатывает платёжный провайдер Lava, сайту передаётся только факт оплаты.</p>
<p>3. Email не показывается другим пользователям. Никнейм — публичный в пределах площадки.</p>
<p>4. Сообщения чатов заказов автоматически удаляются через 24 часа. Аккаунт и связанные с ним данные удаляются по запросу через настройки профиля.</p>
<p>5. Данные хранятся в базе Supabase (Cloudflare/AWS-инфраструктура). Ниже — только легальные услуги; запрещённый контент удаляется модератором.</p>
<p>6. По вопросам и удалению данных: kartonden123@gmail.com</p>
</div>
</main></body></html>`;

Deno.serve((_req) => new Response(html, {
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
}));
