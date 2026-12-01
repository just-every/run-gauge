# Gauge Timer

Gauge Timer lives in the macOS menu bar or the Windows notification area. It uses the same running timer and time drafts as the Gauge web app.

## Install and connect

1. Install Node.js 22.12 or later. Unzip the desktop timer download from **Time** in your Gauge company.
2. In Terminal or PowerShell, open the extracted `gauge-desktop-timer` directory and run:

   ```sh
   npm ci
   npm start
   ```

3. Ask your Gauge owner to make an app credential in **Access → App credentials** with **Desktop timer on assigned projects**, your staff account and the projects you should see. Paste the company origin and the credential into Gauge Timer. The credential is stored using the operating system's secure storage.

## Track and recover time

- Open the tray icon and choose **Start timer…**. Pick a project and task, enter the service and set billability. **Save tray shortcut** lets you start the same selection directly from the tray menu next time.
- When you finish, open **Review and stop timer…** and choose an end. The same timer can be viewed or stopped in web **Time**.
- After five minutes of device inactivity, the timer opens a review. Choose to keep the time through now, stop at the beginning of the idle period or pick an exact end. Gauge reads the operating system's elapsed idle time locally. It captures no screenshots, keystrokes or activity history.
- If you confirm a stop while disconnected, Gauge Timer saves it on this device. It syncs the exact stop and revision when the connection returns, even after you quit and reopen the app. Starting a new timer requires a connection. If the web timer changed in the meantime, Gauge keeps the server's revision and the app asks you to review it.
- Submit the resulting draft in web **Time** when you're ready for approval.
