# The store folder

Every app keeps what the stores show in the same place. A text without a file, or a setting without a value, stays as it is
in the store.

```text
store/
  store.json                             settings, see below
  metadata/ios/<locale>/                 name, subtitle, description, keywords, promotional_text, release_notes (.txt)
                    tv_<name>.txt        the same for Apple TV, where it differs
  metadata/ios/review_notes.txt          for App Review
  metadata/android/<locale>/             title, short_description, full_description (.txt)
  graphics/icon-512.png                  pictures for every language, <locale>/icon-512.png next to it wins
  screenshots/<any>/<locale>/            in the order of their names, dark-… last
```

```jsonc
{
  "bundleId": "io.example.app",
  "locales": ["de-DE", "en-US"],         // Google Play shows only these, others are removed there
  // One address for all, or one per language: { "de-DE": "https://…", "en-US": "https://…" }
  "privacyUrl": "https://…", "supportUrl": "https://…", "marketingUrl": "https://…",
  "copyright": "2026 …",
  "review": { "firstName": "…", "lastName": "…", "email": "…", "demoAccountRequired": false },
  "ios": {
    "primaryCategory": "FINANCE", "secondaryCategory": "PRODUCTIVITY",
    "contentRights": "DOES_NOT_USE_THIRD_PARTY_CONTENT",
    "ageRating": { "gambling": false },  // answers by Apple's names, ageRatingDeclarations in its API
    "screenshots": { "APP_IPHONE_67": "screenshots/ios" }
  },
  "tvos": { "screenshots": { "APP_APPLE_TV": "screenshots/apple-tv" } },
  "android": {
    "defaultLanguage": "de-DE", "contactEmail": "…", "contactWebsite": "https://…",
    "images": { "icon": "graphics/icon-512.png", "featureGraphic": "graphics/feature-graphic.png", "phoneScreenshots": "screenshots/android" }
  }
}
```

Run it with `dry-run: true` first: it compares with both stores, and Google Play checks the whole listing.
Texts that are too long stop everything before the first upload.
