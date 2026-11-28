<div dir="rtl">

# persian-vod-tv

[![GitHub Sponsors](https://img.shields.io/badge/sponsor-30363D?style=for-the-badge&logo=GitHub-Sponsors&logoColor=#EA4AAA)](https://github.com/sponsors/aliir74)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/aliir74)

[English](README.md)

اپ‌های غیررسمی تلویزیون سامسونگ (Tizen) برای سرویس‌های پخش آنلاین فارسی، برای مشترک‌هایی که خارج از ایران زندگی می‌کنند.

> **توضیح مهم.** این پروژه غیررسمی است و هیچ ارتباطی با فیلیمو، شیدا یا سرویس‌های دیگر ندارد. همهٔ نام‌ها متعلق به صاحبانشان است. این پروژه دسترسی رایگان نمی‌دهد: با حساب و اشتراک خودتان، در سایت تلویزیونی خود سرویس وارد می‌شوید. هیچ محتوا، رمز عبور یا سرویس VPN در آن نیست. استفاده از آن با مسئولیت خودتان و در چارچوب قوانین هر سرویس است.

هر اپ یک پوستهٔ ساده است: سایت تلویزیونی خود سرویس را (همان که اپ‌های Android TV و مرورگرش استفاده می‌کنند) تمام‌صفحه باز می‌کند و دکمه‌های پخش ریموت را فعال می‌کند.

| اپ | سرویس | گیت‌وی لازم است؟ | وضعیت |
|---|---|---|---|
| `apps/filimo` | فیلیمو (tv.filimo.com) | بله: فهرست پخش فقط به IP ایران داده می‌شود | کار می‌کند، 720p |
| `apps/sheyda` | شیدا (tv.sheyda.tv) | خیر: همه‌چیز از خارج جواب می‌دهد | کار می‌کند، تا 1080p (آیکون چرخ‌دنده در پخش‌کننده) |

## گیت‌وی (فقط برای فیلیمو)

API فیلیمو فهرست پخش هر فیلم را فقط به IP ایران می‌دهد، ولی خود ویدیو از همه‌جا پخش می‌شود. برای همین `gateway/server.js` روی یک کامپیوتر در شبکهٔ خانه اجرا می‌شود و **فقط درخواست‌های API فیلیمو** را از یک پراکسی HTTP با خروجی ایران عبور می‌دهد. بقیهٔ اپ‌های تلویزیون و خود ویدیو از آن رد نمی‌شوند.

<div dir="ltr">

```
TV app ──> gateway :8090 ──> tv.filimo.com                 (direct)
                       └──> www/api.filimo.com             (through IRAN_PROXY)
TV video player ──────────> stream*.asset.filimo.com       (direct)
```

</div>

گیت‌وی با Node.js خالص و بدون وابستگی نوشته شده است. نشانی‌های API فیلیمو را به خودش برمی‌گرداند، پخش‌کنندهٔ تلویزیون را از لینک‌های MP4 (که فقط در ایران کار می‌کنند) به پخش HLS می‌برد و کیفیت 720p را می‌فرستد (با `PREFERRED_HEIGHT` قابل تغییر است). فقط به دستگاه‌های 192.168.x.x و خود کامپیوتر جواب می‌دهد (با `ALLOW` قابل تغییر است). خروجی ایران را خودتان فراهم می‌کنید (هر پراکسی HTTP، با `IRAN_PROXY`).

<div dir="ltr">

```sh
IRAN_PROXY=http://127.0.0.1:10809 node gateway/server.js   # run it
node gateway/test.js                                        # tests
```

</div>

در پوشهٔ `launchd/` یک نمونه LaunchAgent برای macOS هست که گیت‌وی را همیشه روشن نگه می‌دارد.

## نصب روی تلویزیون

1. [Tizen Studio](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html) را با افزونهٔ Samsung TV نصب کنید و یک پروفایل گواهی سامسونگ بسازید که DUID تلویزیونتان در آن باشد.
2. روی تلویزیون حالت توسعه‌دهنده (Developer Mode) را روشن کنید: در Apps عدد `12345` را بزنید (در نسخه‌های جدیدتر: Apps > App Settings و بعد `12345`) و IP کامپیوترتان را به‌عنوان Host PC وارد کنید.
3. فایل `config.example.sh` را به `config.local.sh` کپی کنید و پر کنید.
4. دستور `scripts/tv.sh sheyda` یا `scripts/tv.sh filimo` را اجرا کنید (فیلیمو به `GATEWAY` و گیت‌وی روشن نیاز دارد).

ورود روی تلویزیون با کدی است که نشان می‌دهد: برای فیلیمو در filimo.com/activate و برای شیدا در sheyda.tv/atv.

## افزودن سرویس جدید

پوشهٔ `apps/<name>/` را با یک `config.xml` (با شناسهٔ `tizen:application` جدید) و یک `index.html` بسازید که سایت تلویزیونی سرویس را باز کند. اگر سرویس API خودش را به IP خارج نمی‌دهد، مثل فیلیمو به یک مسیر در گیت‌وی نیاز دارد.

## حمایت از پروژه

اگر این پروژه به کارتان آمد:

- به مخزن ستاره بدهید
- باگ‌ها را گزارش کنید و PR بفرستید
- از طریق [GitHub Sponsors](https://github.com/sponsors/aliir74) یا [Buy me a coffee](https://www.buymeacoffee.com/aliir74) حمایت کنید

## مجوز

MIT

</div>
