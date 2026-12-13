My personal website!!!!

<img src="https://user-images.githubusercontent.com/51148048/194741992-ea661053-7fa4-49c8-9865-b9e6de1c4b09.gif" width="128">

## Profile links

Open `index.html` directly to preview the site. Edit the four link labels and destinations in the HTML. The [React component](src/profile-links.jsx) reads those links and uses [Glisse](https://glisse.kelvinzhang.com/) to draw a single clear lens on hover, press or keyboard focus. The links work without JavaScript.

After editing the component, run `npm ci` and `npm run build` with Node.js 20 or newer. Commit the generated `profile-links.js` with the source so GitHub Pages and local previews can load it without a build step. The bundle includes [Glisse](vendor/GLISSE-LICENSE.txt) and [React, React DOM and Scheduler](vendor/REACT-LICENSE.txt).

To check the glass, run `python3 -m http.server 8000 --bind 127.0.0.1` from this directory. Open the [layout checks](http://127.0.0.1:8000/tests/liquid-glass-optics.html) and [touch and keyboard checks](http://127.0.0.1:8000/tests/liquid-glass-interaction.html) in a browser.

## Private analytics

Analytics are available after signing in to [Umami Cloud](https://cloud.umami.is/analytics/us/websites/f06bb6e1-9100-4b63-afc7-96770958ec4c). Keep Share URLs disabled and the website in the personal account to keep the dashboard private. The website ID in the HTML is a public collection identifier, not a credential for reading analytics.

Use **Sessions** to inspect anonymous visitor activity, approximate location, device, and referral information. **Visible time** events add estimated time spent with this page visible. Each event contains a temporary `page_view` identifier and cumulative `visible_seconds`; use the latest/highest value for each page view, rather than adding its checkpoints together. This custom metric is separate from Umami's built-in Visit duration, which relies on multiple pageviews and is not suitable for this one-page website.

The timer pauses when the page is hidden and reports every 30 seconds and when leaving or hiding the page. Closing a browser, losing connectivity, or using a blocker can prevent the final update, so times and visitor counts are estimates. This measures visibility, not attention or a person's identity.

`analytics.js` must load before the official Umami tracker to install its before-send hook. Tracking is restricted to `w-jiaqi.github.io`, respects Do Not Track, Global Privacy Control, and Umami's local opt-out, and removes query strings and fragments from collected URLs. It does not store its page-view identifier between page loads. Local and file previews send no analytics events.

Run timing and privacy checks with `node --test tests/analytics.test.cjs`.
