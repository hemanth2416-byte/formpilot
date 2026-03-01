# FormPilot 2026 — Privacy Policy

_Last updated: 2026-02-21_

---

## What data does FormPilot collect?

FormPilot collects only the information you type into its profile form:

- Name (first, last)
- Email address
- Phone number
- Home address (street, city, state, postal code, country)
- LinkedIn URL and personal website URL
- Work authorization and employment preferences (e.g., work mode, travel willingness)
- Optional: Equal Employment Opportunity (EEO) answers (gender, race/ethnicity, disability status, veteran status) — only if you choose to enter them

FormPilot does **not** collect browsing history, page content, credentials,
financial information, or any information you do not explicitly enter into its
profile fields.

---

## Where is your data stored?

All data is stored **locally on your device** using the browser's built-in
`chrome.storage.local` API. Your profile never leaves your browser. FormPilot
has no servers, no accounts, and no cloud sync.

---

## How is your data protected?

Every personally-identifiable field (name, email, phone, address, etc.) is
encrypted with **AES-GCM 256-bit encryption** before being written to local
storage. The encryption key is generated fresh each time you start your browser
and is stored only in `chrome.storage.session`, which the browser clears
automatically when you close it. The key is never written to disk and never
transmitted over the network.

---

## What is NOT collected or transmitted?

- FormPilot makes **zero outbound network requests**. It never contacts any
  external server, analytics service, or telemetry endpoint.
- FormPilot does **not** read the content of pages you visit beyond scanning
  form fields on the current tab when you click "Fill Form".
- FormPilot does **not** track which sites you visit or store any browsing data.

---

## Third parties

FormPilot shares your data with **no third parties**. There are no analytics
libraries, advertising SDKs, crash reporters, or external API calls of any
kind in the extension.

---

## How do you delete your data?

You can delete your profile at any time from the FormPilot popup. This
permanently removes all stored fields from `chrome.storage.local`. You can
also uninstall the extension — Chrome automatically clears all extension
storage when an extension is removed.

---

## Contact

If you have questions or concerns about this privacy policy, please open an
issue at the project repository or contact the developer directly through the
Chrome Web Store listing.
