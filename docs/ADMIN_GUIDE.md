# Office Guide: Admin Guide

The admin panel controls what visitors see on the digital signage (kiosk) screens
on each floor: the office guide, announcements, and the screen colours.

## Addresses

| What | Address |
|---|---|
| **Admin panel** (sign in) | http://10.100.14.6:3001/login |
| **Full office guide** (all floors) | http://10.100.14.6:3001/ |
| **Ground Floor screen** | http://10.100.14.6:3001/floor/0 |
| **1st Floor screen** | http://10.100.14.6:3001/floor/1 |
| **2nd Floor screen** | http://10.100.14.6:3001/floor/2 |
| **3rd Floor screen** | http://10.100.14.6:3001/floor/3 |
| **4th Floor screen** | http://10.100.14.6:3001/floor/4 |
| **5th Floor screen** | http://10.100.14.6:3001/floor/5 |

Each signage screen opens the address for its own floor. Changes you save appear
on the screens **within a few seconds**. Nobody needs to touch the screens.

---

## Task 1: Add an office

1. In the sidebar, open **Offices** and click **New Office**.
2. **Location:** choose the **Floor** and type the **Room number**.
   Room numbers must be unique in the whole building.
3. **Identity:** type the **Office name** in English (**EN**) and Amharic (**አማ**).
   A green dot means that language is filled in.
4. **People** (optional): the contact person, in both languages.

![Office form: location, name and contact](admin-guide/how-office-1-form.png)

5. **Services** (recommended): click **Add service** and type what visitors can do
   at this office, in both languages. Add one row per service.
6. Click **Create office**.

![Office form: services](admin-guide/how-office-2-services.png)

The office now appears in the list. To change it later, click the pencil. To set
the order offices appear in on a floor, use **Reorder**.

![The new office in the list](admin-guide/how-office-3-saved.png)

---

## Task 2: Create an announcement

1. Open **Announcements** and click **New Announcement**.
2. **Media:** click the upload area and choose an image (JPG or PNG) or a video (MP4).
   A preview appears.
3. **Title** (required) and **Caption** (optional, for your own notes).

![Announcement: media and title](admin-guide/how-ann-1-media.png)

4. **Show on floors:** choose where it plays.
   - Keep **All floors** ticked to show it on every screen, including floors added later.
   - **Or** untick **All floors** and tick only the floors you want, for example only the 2nd Floor.
   - The line underneath confirms the choice, for example "Plays on 1 of 6 floors: 2nd Floor".

![Announcement: choosing floors](admin-guide/how-ann-2-floors.png)

5. **Playback & scheduling:**
   - **Duration:** how many seconds an image stays on screen. Videos always play to the end.
   - **Visible:** turn off to save it without showing it yet.
   - **Video sound:** only for videos.
   - **Start / End date** (optional): it plays only between these dates and stops by itself.
6. Click **Create announcement**.

![Announcement: playback and scheduling](admin-guide/how-ann-3-schedule.png)

> An announcement only appears on a floor whose screen is set to show announcements.
> See Task 3.

---

## Task 3: Choose what each screen shows

Open **Display**. Each floor has its own setting:

| Mode | The screen shows |
|---|---|
| **Office guide** | Only the office directory. |
| **Announcements** | Only the announcements, full screen, one after another. |
| **Both, alternating** | The office guide for the number of seconds you set, then the announcements, then repeats. |

**Showing on all screens or only some:**
1. Use **Set all floors** to give every floor the same mode,
   **or** change the mode only on the floors you want.
2. For **Both, alternating**, set **Guide for … s** (how long the office guide stays before the announcements).
   - **Same time on every floor:** type the seconds (5 to 3600) in **Guide time for all floors**
     at the top, then click **Apply to all** (or press Enter). Every floor gets that time;
     you can still change one floor afterwards. Nothing changes until you click **Save floor settings**.
3. For **Both, alternating** and **Announcements**, a checkbox under the floor
   decides what happens when the floor has **nothing to play**: no announcements
   for it, all hidden, or all past their end date. It is ticked by default.
   - **Both, alternating**, *"…show only the office guide"*:
     - **Ticked:** the screen stays on the office guide.
     - **Unticked:** it shows "No announcements to show" for the timer's length, then the guide.
   - **Announcements**, *"…show the office guide instead"*:
     - **Ticked:** the screen shows the office guide.
     - **Unticked:** it shows the "No announcements to show" page until a new announcement is available.
   - Either way, when an announcement becomes available again (added, start date
     reached, or switched on), the screen goes back to playing it by itself.
   - When an announcement's **end date** passes, screens stop it within about a minute.
   - **Videos:** if a video is the only announcement on an **Announcements** floor, it
     plays again and again without stopping. On a **Both, alternating** floor it plays
     once, then the office guide shows for the timer's length, then the video again.
4. Click the **eye** next to a floor to see it in the **Live preview** on the right.
5. Click **Save floor settings**. Changed floors have a yellow mark until you save.

![Display: setting the 2nd Floor to Both](admin-guide/how-display-1-set.png)

![Display: "Guide time for all floors" set to 45 s and applied to every floor](admin-guide/how-display-alltime.png)

![Display: the "no announcements" option; the preview shows "office guide only"](admin-guide/how-display-fallback.png)

![Display: a floor on "Announcements" with nothing to play shows the office guide instead](admin-guide/how-display-fallback-announcements.png)

**Which announcements a floor plays** is decided in two places:
- the floors you ticked on each announcement (Task 2, step 4), and
- the **On kiosks** switch in the Announcements list, which shows or hides an
  announcement everywhere without deleting it.

To stop an announcement on one floor only, edit it and untick that floor.

---

## Task 4: Check your changes

After saving, check in any of these ways:

1. **Live preview:** on the **Display** page, click the floor's button (G, 1–5) in
   **Live preview**. It shows that floor's mode, real offices and announcements.

2. **Announcements list:** click a **floor** chip (for example **2nd Floor**) to see
   exactly what plays on that floor. The **Status** column shows:
   - **Live:** playing now
   - **Scheduled:** starts later
   - **Ended:** past its end date
   - **Hidden:** switched off

![Announcements on the 2nd Floor](admin-guide/how-ann-4-saved.png)

   Click a picture in the **Preview** column to see the full image, or to play the
   video with sound and controls. Close it with **×** or **Esc**.

![Viewing an announcement video from the Preview column](admin-guide/how-ann-viewer-video.png)

3. **Open the floor's screen** in your browser, for example
   http://10.100.14.6:3001/floor/2. Type the office name in the search box to find a
   new office.

![The new office on the 2nd Floor screen](admin-guide/how-office-4-kiosk.png)

   With **Both, alternating**, the screen shows the office guide first, then the
   announcements:

![2nd Floor screen: office guide](admin-guide/how-check-1-kiosk-guide.png)
![2nd Floor screen: the announcement playing](admin-guide/how-check-2-kiosk-announcement.png)

4. **On the physical screen:** walk to the floor or ask someone there. Changes appear
   within a few seconds.

**If a change doesn't appear:**
- Check that you clicked **Save**.
- For announcements, check the **Status** column, the **On kiosks** switch, the ticked
  floors, and the start date.
- Check that the floor's **Display** mode includes announcements.
- A "Both, alternating" or "Announcements" floor that only shows the office guide
  usually has no announcements to play. Check the Announcements list with that
  floor's chip selected.
- As a last resort, refresh the screen's browser (**F5**).

---

## Other pages

- **Dashboard:** building overview: floors, offices, translation coverage, offices missing Amharic.
- **Floors:** add or edit floors (number, English and Amharic name, active). Inactive floors are hidden from the screens.
- **Theme:** the colours of all screens. Pick a preset, check the preview, click **Save theme**.
- **Users:** add users (they receive a temporary password by email), activate or deactivate, reset passwords. **Roles** and **Permissions** control what each user can do.
- **Profile** (your name, top-right): your details and **Change password**. A new password must be at least 8 characters and different from the current one.
- **Day / Night / Auto** (bottom of the sidebar): the admin panel's own colours. This doesn't change the screens.

![Dashboard](admin-guide/02-dashboard.png)
![Theme](admin-guide/10-theme.png)
