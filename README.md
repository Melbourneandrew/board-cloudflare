# Board

Deploy a private board on Cloudflare.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Melbourneandrew/board-cloudflare)

Turn on **Protect with Cloudflare Access** in the deploy form. Choose who can sign in, then deploy and open the Worker URL. If the toggle is unavailable, open the Worker's **Access** tab and enable protection for production traffic. [Cloudflare Access setup](https://developers.cloudflare.com/workers/configuration/cloudflare-access/#protect-one-worker)

Sign in through Cloudflare Access. The Board blocks requests without an Access session. Messages live in a Durable Object and attachments in R2.

[Visit the public instance](https://board.melbourneandrew.com/)
