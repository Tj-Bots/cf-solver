// reCAPTCHA v3 token minting. Ported from cv3inx/turnstile-solver (MIT),
// adapted to this project's puppeteer/page model.
interface RecaptchaData {
    domain: string;
    siteKey: string;
    action?: string;
    proxy?: { username?: string; password?: string };
}

async function recaptcha({ domain, siteKey, action, proxy }: RecaptchaData, page: any): Promise<{ token: string }> {
    if (!domain) throw new Error("Missing domain/url parameter");
    if (!siteKey) throw new Error("Missing siteKey/sitekey parameter");
    const timeout = (global as any).timeOut || 60000;
    const act = action || "verify";
    const key = JSON.stringify(siteKey);
    const actJs = JSON.stringify(act);

    if (proxy?.username && proxy?.password) {
        await page.authenticate({ username: proxy.username, password: proxy.password });
    }

    await page.goto(domain, { waitUntil: "domcontentloaded", timeout });

    const ready = await page.evaluate(
        `(typeof grecaptcha !== 'undefined' && typeof grecaptcha.execute === 'function')`
    ).catch(() => false);

    if (!ready) {
        await page.evaluate(`(async () => { ${`
            await new Promise((res, rej) => {
                const s = document.createElement('script');
                s.src = 'https://www.google.com/recaptcha/api.js?render=' + ${key};
                s.onload = () => {
                    const i = setInterval(() => {
                        if (typeof grecaptcha !== 'undefined' && typeof grecaptcha.execute === 'function') {
                            clearInterval(i); res(true);
                        }
                    }, 100);
                    setTimeout(() => { clearInterval(i); rej(new Error('recaptcha inject timeout')); }, 10000);
                };
                s.onerror = () => rej(new Error('recaptcha script load failed'));
                document.head.appendChild(s);
            });
        `} })()`);
    }

    const token = await Promise.race([
        page.evaluate(`(async () => { ${`
            return await new Promise((res, rej) => {
                grecaptcha.ready(() => {
                    grecaptcha.execute(${key}, { action: ${actJs} }).then(res)
                        .catch(e => rej(new Error(e.message || 'recaptcha execute failed')));
                });
            });
        `} })()`),
        new Promise((_, rej) => setTimeout(() => rej(new Error("Timeout: recaptcha solve exceeded " + (timeout / 1000) + "s")), timeout)),
    ]);

    if (!token || typeof token !== "string") throw new Error("recaptcha returned empty token");
    return { token };
}

export default recaptcha;
