# Google setup

Both are optional: without Google sign-in, people get in with one-time links. Both live in one Google Cloud project of your
organization. Google changes these screens now and then: names may differ a little.

## Sign-in

1. In the [Google Cloud console](https://console.cloud.google.com), create a project.
2. Under **Google Auth Platform** (OAuth consent screen), choose the audience **Internal**. Only people
   of your organization can then sign in.
3. Under **Clients**, create a client of type **Web application** with this authorized redirect URI,
   using your own address:

   ```
   https://decisions.example.com/auth/google/callback
   ```

4. Download the client's JSON and give it to Nexo, with your Workspace domain. The secret is not printed:

   ```sh
   ./nexo setup --google client_secret.json --domains example.com
   ```

   Then delete the downloaded file.

The server asks only for name and e-mail. It accepts only accounts that Google says belong to one of the
allowed Workspace domains, so personal Gmail accounts do not get in.

## Google Chat

People get a direct message when an answer of theirs is needed, reminders after 2 and 5 working days,
and can approve from the message. Without this, the queue on the site shows the same requests.

1. In the same project, enable the **Google Chat API**.
2. Under **IAM & Admin → Service Accounts**, create a service account. It needs no roles. In its **Keys**
   tab, create a **JSON** key.
3. In the Chat API's **Configuration** page:
   - Name, avatar and description: whatever your team will recognize.
   - Turn on **Interactive features**. The server understands both kinds of app, so **Build this Chat app
     as a Google Workspace add-on** can stay on or off.
   - **Connection settings**: **HTTP endpoint URL**, with your own address:

     ```
     https://decisions.example.com/webhooks/google-chat
     ```

   - If it asks for an **Authentication audience**, choose **Project number**.
   - **Visibility**: your team.
4. Put these in `.env` and run `./nexo up`:

   ```sh
   GOOGLE_CHAT_SERVICE_ACCOUNT=   # output of: base64 -w0 key.json
   GOOGLE_CHAT_PROJECT_NUMBER=    # the project's number, not its ID
   ```

   Then delete the downloaded key file. Whoever has it can write to people as the app.
5. Each person finds the app in Google Chat, sends it any message, and opens the link it answers with.
   The Chat account must have the same e-mail as the person on the site.

## If the server is inside a private network

Google only needs to reach one address: `POST /webhooks/google-chat`. Every request there is checked for
Google's signature and for your project. The rest can stay on the internal network. With Caddy:

```
decisions.example.com {
  @chat {
    method POST
    path /webhooks/google-chat
  }
  handle @chat {
    reverse_proxy 127.0.0.1:3000
  }
  @inside remote_ip private_ranges
  handle @inside {
    reverse_proxy 127.0.0.1:3000
  }
  handle {
    respond 404
  }
}
```

`remote_ip` sees the address that connects to Caddy. If another proxy or a tunnel sits in front, every
request may look internal: block the other paths there instead.

The server itself must be able to reach `accounts.google.com`, `oauth2.googleapis.com`,
`www.googleapis.com` and `chat.googleapis.com`.
