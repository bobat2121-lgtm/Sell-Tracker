# Sell Tracker

One-panel phone app for ASST and MSTR. It checks prices every 15 seconds in
market hours and pings your phone when the rule says to sell or buy back. It never
connects to a brokerage and cannot trade: you type in shares and average price.

## Put it on your phone

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/bobat2121-lgtm/Sell-Tracker)

1. Press the button, choose a passcode, paste a free key from finnhub.io, and
   press **Create and deploy**.
2. Open the app's address on your phone and follow the screen. On iPhone, use
   Safari and add it to your Home Screen first.

No button? On a computer with Node 22+, double-click `setup.cmd` (Windows) or run
`npm install && npm run setup`. Run it again any time to update; holdings stay.

## The rule (public/engine.js)

| Bitcoin / its 200-week average | What happens |
|---|---|
| Below 1x | Sell nothing. Every 30 days, move 25% of the preferreds back into the stock they came from |
| 1x to 2x | Hold |
| 2x to 2.5x | Sell 10% of the shares left at each 30% stock gain |
| Above 2.5x | Sell 20% of the shares left at each 30% stock gain |

- Steps compound from your break-even (+30%, +69%, +120%), separately for ASST and MSTR.
- A step passed while bitcoin is under 2x is spent. It does not come back as a sale later.
- Proceeds go to STRC. For ASST you can pick SATA when you record the trade.
- SATA you type in counts as ASST's, STRC as MSTR's. STRC bought with ASST money goes back to ASST.
- A waiting sale is dropped if the stock slips 3% under its step, and can fire again.
- One ping per signal, and one when bitcoin changes zone. Regular US market hours only.
- The 200-week average is the plain average of the last 200 weekly closes (Kraken, with Coinbase as backup), refreshed every 6 hours.
- If bitcoin's price or average goes missing or old, there are no signals. You get a ping if a price feed is down for 15 minutes.
- A jump of more than 80% up or 45% down between checks pauses that stock, in case of a split.

## Safety

- Holdings live in your own Cloudflare account, behind your passcode. Five wrong tries locks out for 15 minutes.
- Changing the passcode signs out every device.
- The zones come from a model built on three past bitcoin cycles. It is a rule you chose, not financial advice.

`npm test` runs the rule tests.
