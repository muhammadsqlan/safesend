import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "extension", "store-assets");
const sourceDir = path.join(outDir, "source");
const chrome = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

const colors = {
  ink: "#111827",
  muted: "#5f6b67",
  line: "#d9e2dc",
  bg: "#f5f8f5",
  green: "#16745d",
  greenDark: "#0f5d49",
  mint: "#e7f4ee",
  blue: "#2f6fed",
  gold: "#f4b942",
};

function pageShell({ width, height, title, body, extraCss = "" }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=${width}, initial-scale=1">
    <title>${title}</title>
    <style>
      * { box-sizing: border-box; }
      html, body { width: ${width}px; height: ${height}px; margin: 0; overflow: hidden; }
      body {
        background: ${colors.bg};
        color: ${colors.ink};
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        letter-spacing: 0;
      }
      ${extraCss}
    </style>
  </head>
  <body>${body}</body>
</html>`;
}

function iconHtml() {
  return pageShell({
    width: 128,
    height: 128,
    title: "SafeSend Icon",
    extraCss: `
      body { background: #ffffff; display: grid; place-items: center; }
      .icon {
        width: 128px;
        height: 128px;
        background: linear-gradient(145deg, ${colors.green}, ${colors.greenDark});
        border-radius: 28px;
        display: grid;
        place-items: center;
      }
    `,
    body: `<div class="icon">
      <svg width="88" height="88" viewBox="0 0 88 88" aria-hidden="true">
        <path d="M44 8 72 18v21c0 18.2-11.7 32.7-28 41-16.3-8.3-28-22.8-28-41V18L44 8Z" fill="#ffffff" opacity=".98"/>
        <path d="M24 43 64 24 51 65 43 49 24 43Z" fill="${colors.green}"/>
        <path d="M43 49 64 24 36 45" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>
      </svg>
    </div>`,
  });
}

function popupMock({ settings = false } = {}) {
  const tokens = settings ? ["[NAME_1]", "[CARD_1]", "[SSN_1]"] : ["[GIVEN_NAME_1]", "[SURNAME_1]", "[SSN_1]", "[EMAIL_1]"];
  const checks = [
    "Names",
    "Email",
    "Phone",
    "SSN",
    "Cards",
    "Tax and bank",
    "IDs",
    "Street address",
    "URLs and IPs",
    "City/state/ZIP",
  ];
  return `<div class="popup">
    <div class="popup-head">
      <div>
        <div class="eyebrow">Local protection</div>
        <div class="popup-title">SafeSend</div>
      </div>
      <div class="pill">Protected</div>
    </div>
    <div class="label">Input</div>
    <div class="box raw">My name is Alex Rivera. My SSN is 472-81-0094. Email me at alex@example.com.</div>
    <div class="label">Output</div>
    <div class="box safe">My name is ${settings ? "[NAME_1] [NAME_2]" : "[GIVEN_NAME_1] [SURNAME_1]"}. My SSN is [SSN_1]. Email me at [EMAIL_1].</div>
    <div class="tokens">${tokens.map((token) => `<span>${token}</span>`).join("")}</div>
    <div class="settings">
      <div class="select">${settings ? "Category labels" : "Specific labels"}</div>
      <div class="grid">${checks
        .map((check, index) => `<div class="check"><b>${index === 9 && !settings ? "" : "&#10003;"}</b>${check}</div>`)
        .join("")}</div>
      <div class="inline-setting"><b>S</b><span>Show SafeSend in text boxes</span><i></i></div>
    </div>
    <div class="buttons"><span>Protect</span><span>Reveal</span><span>Copy</span><span>Reset</span></div>
  </div>`;
}

const screenshotCss = `
  .frame {
    width: 1280px;
    height: 800px;
    padding: 54px 64px;
    display: grid;
    grid-template-columns: 1fr 438px;
    gap: 48px;
    background:
      radial-gradient(circle at 88% 10%, rgba(47,111,237,.11), transparent 30%),
      linear-gradient(180deg, #fbfdfb, ${colors.bg});
  }
  .copy { padding-top: 42px; }
  .brand { color: ${colors.green}; font-weight: 800; font-size: 20px; margin-bottom: 18px; }
  h1 { font-size: 60px; line-height: 1.02; margin: 0 0 22px; letter-spacing: 0; max-width: 690px; }
  .lead { color: ${colors.muted}; font-size: 24px; line-height: 1.36; max-width: 640px; margin: 0 0 34px; }
  .proof { display: flex; gap: 12px; flex-wrap: wrap; }
  .proof span { background: #fff; border: 1px solid ${colors.line}; border-radius: 999px; padding: 10px 14px; color: #36524a; font-size: 17px; font-weight: 700; }
  .compare { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 46px; max-width: 720px; }
  .mini { background: #fff; border: 1px solid ${colors.line}; border-radius: 8px; padding: 18px; min-height: 150px; box-shadow: 0 12px 30px rgba(20,45,35,.08); }
  .mini h2 { font-size: 17px; margin: 0 0 12px; color: ${colors.green}; }
  .mini p { font-size: 18px; line-height: 1.42; margin: 0; color: ${colors.muted}; }
  .popup { background: #fff; border: 1px solid ${colors.line}; border-radius: 8px; box-shadow: 0 24px 70px rgba(16,38,31,.22); padding: 16px; width: 438px; }
  .popup-head { display: flex; justify-content: space-between; align-items: end; margin-bottom: 14px; }
  .eyebrow { color: ${colors.green}; font-size: 14px; font-weight: 800; }
  .popup-title { font-size: 24px; font-weight: 800; }
  .pill { color: ${colors.green}; border: 1px solid ${colors.line}; border-radius: 999px; padding: 5px 10px; font-size: 13px; font-weight: 800; }
  .label { color: ${colors.muted}; font-size: 13px; font-weight: 800; margin: 10px 0 6px; }
  .box { background: #fbfcfa; border: 1px solid ${colors.line}; border-radius: 6px; padding: 12px; font-size: 15px; line-height: 1.4; min-height: 84px; }
  .safe { color: ${colors.greenDark}; background: #f6fbf8; }
  .tokens { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .tokens span { background: ${colors.mint}; border: 1px solid #c4ded2; border-radius: 999px; color: #205c49; font-size: 12px; font-weight: 800; padding: 4px 8px; }
  .settings { margin-top: 14px; border-top: 1px solid ${colors.line}; padding-top: 12px; }
  .select { border: 1px solid ${colors.line}; border-radius: 6px; padding: 9px 10px; color: ${colors.ink}; font-weight: 700; font-size: 14px; margin-bottom: 10px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 8px; }
  .check { color: ${colors.muted}; font-size: 13px; display: flex; gap: 6px; align-items: center; }
  .check b { color: ${colors.green}; display: inline-block; width: 13px; }
  .inline-setting { align-items: center; border-top: 1px solid ${colors.line}; display: flex; gap: 8px; margin-top: 12px; padding-top: 12px; font-size: 13px; font-weight: 700; }
  .inline-setting b { align-items: center; background: ${colors.green}; border-radius: 50%; color: #fff; display: inline-flex; font-size: 10px; height: 22px; justify-content: center; width: 22px; }
  .inline-setting i { background: ${colors.green}; border-radius: 999px; height: 20px; margin-left: auto; position: relative; width: 34px; }
  .inline-setting i::after { background: #fff; border-radius: 50%; content: ""; height: 14px; position: absolute; right: 3px; top: 3px; width: 14px; }
  .buttons { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 14px; }
  .buttons span { text-align: center; border-radius: 6px; border: 1px solid ${colors.line}; padding: 8px; font-weight: 800; }
  .buttons span:first-child { background: ${colors.green}; color: #fff; border-color: ${colors.greenDark}; }
`;

function screenshotOneHtml() {
  return pageShell({
    width: 1280,
    height: 800,
    title: "SafeSend Screenshot",
    extraCss: screenshotCss,
    body: `<main class="frame">
      <section class="copy">
        <div class="brand">SafeSend</div>
        <h1>Redact private details right where you type.</h1>
        <p class="lead">SafeSend checks text locally, signals when private details are found, and replaces them only when you click. It works in chat, search, and other eligible text boxes.</p>
        <div class="proof"><span>Sensitive-text alert</span><span>Local model</span><span>No server upload</span></div>
        <div class="compare">
          <div class="mini"><h2>Before</h2><p>Alex Rivera, 472-81-0094, alex@example.com</p></div>
          <div class="mini"><h2>After</h2><p>[GIVEN_NAME_1] [SURNAME_1], [SSN_1], [EMAIL_1]</p></div>
        </div>
      </section>
      ${popupMock()}
    </main>`,
  });
}

function screenshotTwoHtml() {
  return pageShell({
    width: 1280,
    height: 800,
    title: "SafeSend Settings Screenshot",
    extraCss: screenshotCss,
    body: `<main class="frame">
      <section class="copy">
        <div class="brand">SafeSend</div>
        <h1>Choose what gets replaced.</h1>
        <p class="lead">Use specific placeholders, category labels, or simple dummy tokens. Toggle each data type to match the way you work.</p>
        <div class="proof"><span>Names</span><span>Cards</span><span>SSNs</span><span>Phones</span><span>Bank details</span></div>
        <div class="compare">
          <div class="mini"><h2>Category labels</h2><p>[NAME_1], [CARD_1], [SSN_1]</p></div>
          <div class="mini"><h2>Dummy labels</h2><p>[DUMMY_1], [DUMMY_2], [DUMMY_3]</p></div>
        </div>
      </section>
      ${popupMock({ settings: true })}
    </main>`,
  });
}

function smallPromoHtml() {
  return pageShell({
    width: 440,
    height: 280,
    title: "SafeSend Small Promo",
    extraCss: `
      body { background: linear-gradient(135deg, #ffffff, #edf7f1); padding: 28px; }
      .mark { width: 64px; height: 64px; border-radius: 16px; background: ${colors.green}; display: grid; place-items: center; margin-bottom: 18px; }
      h1 { margin: 0 0 10px; font-size: 38px; line-height: 1; }
      p { margin: 0; color: ${colors.muted}; font-size: 18px; line-height: 1.3; width: 320px; }
    `,
    body: `<div class="mark">
      <svg width="42" height="42" viewBox="0 0 88 88"><path d="M44 8 72 18v21c0 18.2-11.7 32.7-28 41-16.3-8.3-28-22.8-28-41V18L44 8Z" fill="#fff"/><path d="M24 43 64 24 51 65 43 49 24 43Z" fill="${colors.green}"/></svg>
    </div>
    <h1>SafeSend</h1>
    <p>Redact private details locally before sharing browser text.</p>`,
  });
}

function marqueeHtml() {
  return pageShell({
    width: 1400,
    height: 560,
    title: "SafeSend Marquee",
    extraCss: screenshotCss + `
      .frame { width: 1400px; height: 560px; padding: 44px 72px; grid-template-columns: 1fr 380px; gap: 44px; }
      .copy { padding-top: 24px; }
      h1 { font-size: 58px; max-width: 760px; }
      .lead { font-size: 23px; max-width: 700px; }
      .compare { margin-top: 28px; }
      .popup { transform: scale(.86); transform-origin: top right; }
    `,
    body: `<main class="frame">
      <section class="copy">
        <div class="brand">SafeSend</div>
        <h1>Private details stay on your device.</h1>
        <p class="lead">Replace names, cards, SSNs, email addresses, phone numbers, IDs, and addresses before text leaves your browser.</p>
        <div class="proof"><span>Local-first</span><span>Custom redaction</span><span>Inline text-box control</span></div>
      </section>
      ${popupMock({ settings: true })}
    </main>`,
  });
}

async function render(name, width, height, html) {
  const htmlPath = path.join(sourceDir, `${name}.html`);
  const pngPath = path.join(outDir, `${name}.png`);
  await writeFile(htmlPath, html);

  await new Promise((resolve, reject) => {
    const child = spawn(chrome, [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--window-size=${width},${height}`,
      `--screenshot=${pngPath}`,
      pathToFileURL(htmlPath).href,
    ]);

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`Chrome screenshot failed for ${name} with code ${code}`));
    });
  });

  console.log(`${name}.png (${width}x${height})`);
}

await mkdir(sourceDir, { recursive: true });

await render("store-icon-128", 128, 128, iconHtml());
await render("screenshot-main-1280x800", 1280, 800, screenshotOneHtml());
await render("screenshot-settings-1280x800", 1280, 800, screenshotTwoHtml());
await render("small-promo-tile-440x280", 440, 280, smallPromoHtml());
await render("marquee-promo-tile-1400x560", 1400, 560, marqueeHtml());

console.log(`Store assets written to ${path.relative(root, outDir)}`);
