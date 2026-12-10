# Risad Like.site

## Render এ চালু করার ধাপ
1. এই ফোল্ডারটা GitHub এ নতুন রিপোজিটরিতে আপলোড করুন।
2. Render → **New → Blueprint** → রিপোজিটরি বেছে নিন (render.yaml থেকে ওয়েব সার্ভিস ও Postgres নিজে তৈরি হবে)।
3. যখন চাইবে, দিন: `ADMIN_USER`, `ADMIN_PASS` (আপনার অ্যাডমিন লগইন), চাইলে `TG_TOKEN`, `TG_CHAT` (Telegram)।
4. ডিপ্লয় শেষ হলে সাইট খুলে ADMIN_USER ও ADMIN_PASS দিয়ে লগইন করুন → অ্যাডমিন প্যানেল আসবে।
5. অ্যাডমিন → ⚙ সেটিংসে Like API URL ও Key বসান।

## লাইক API মেলানো
`server.js` এর `sendLikes()` ফাংশনে আপনার API এর ডকুমেন্টেশন অনুযায়ী URL, মেথড ও প্যারামিটার ঠিক করুন।

## নিজের কম্পিউটারে চালানো
`npm install` → `.env.example` কপি করে `.env` বানান → `node --env-file=.env server.js`

## Telegram
@BotFather থেকে বট বানিয়ে TG_TOKEN নিন, বটকে মেসেজ দিয়ে আপনার চ্যাট আইডি TG_CHAT এ দিন।
