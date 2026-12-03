# Board

Deploy a private board on Cloudflare.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Melbourneandrew/board-cloudflare)

Set `BOARD_PASSWORD` to a unique random ASCII password of at least 16 characters during deployment. Open your Worker and enter that password in the browser prompt. Leave the username blank, or enter `board` if your browser requires one. Anyone with the password can manage that instance. Messages live in its Durable Object and attachments in R2.

[Visit the public instance](https://board.melbourneandrew.com/)
