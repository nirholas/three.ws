# Model library

[three.ws/models](https://three.ws/models) is where people share 3D models. Open one, look at it in 3D, then download it or print it.

> **Selling is switched off** while free sharing is tested. What this page says about prices and buying applies once `MODEL_SALES_ENABLED=true` is set; until then the server refuses a price and a purchase.

## Share a model

Go to [My models](https://three.ws/models/mine), drop in a GLB, STL, 3MF, OBJ or PLY file, and choose who can have it:

| Setting | What people can do |
|---|---|
| Free | Look, download and print. You choose the licence. |
| For sale | Look at a lower-detail copy. Pay, then download and print the real file. |
| View only | Look at a lower-detail copy. |

Buyers pay in USDC on Solana, straight to your wallet. three.ws keeps 10%, taken in the same payment. To sell, first add a payout wallet in your [dashboard](https://three.ws/dashboard/monetize).

Every model is checked before it goes live: that the file opens, that the [content policy](./materialize.md#content-policy) allows it, and that the pictures and words are safe to show.

## How your file is protected

- Your file is stored privately. It has no public address.
- The 3D view shows a rougher copy: at most 12% of the triangles (never over 20,000), textures shrunk to 512 pixels, names and animation removed. It loads through a link that stops working after 10 minutes.
- The real file is only handed to you and to people who paid. Their link works for an hour.

Anything a browser can show, someone can save. What they can save here is the rough copy. A very simple shape cannot be made much rougher, and My models tells you when that is the case. A model you already published somewhere else is not protected by listing it here.

If you take down a model that people bought, they can still download it.

## API

| Call | Does |
|---|---|
| `GET /api/model-listings` | Search. `q`, `category`, `access`, `sort` (`popular`, `new`), `limit`, `offset`. |
| `GET /api/model-listings/:id` | One model, with a short-lived `preview_url`. |
| `POST /api/model-listings/:id/download` | A link to the file, if you may have it. |
| `POST /api/model-listings` | Start a listing. Returns `upload_url`; `PUT` the GLB there. |
| `POST /api/model-listings/:id/publish` | Check the file and go live. |
| `PATCH`, `DELETE /api/model-listings/:id` | Change it or take it down. |

`POST /api/print/job` accepts `listing_id` for a model you may download. Buying uses `POST /api/marketplace/buy-asset` with `item_type: "model"`.

## Running it yourself

1. Create a second storage bucket with **no public domain** and set `S3_PRIVATE_BUCKET`. The key in `S3_ACCESS_KEY_ID` needs read and write on it. Never point it at `S3_BUCKET`: that one is public, and the server refuses the setting.
2. Give the bucket a CORS rule so browsers can upload to it and read print files from it:

```json
[{ "AllowedOrigins": ["https://three.ws"], "AllowedMethods": ["GET", "PUT"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
```

3. Apply the migration `20261227120000_model_listings.sql`.
4. To open selling, set `MODEL_SALES_ENABLED=true`. Free sharing does not need it.
5. The fee is 1000 basis points. Change it with `MODEL_SALES_FEE_BPS` (0 to 1000). It is only taken when a treasury wallet is configured (`MARKETPLACE_PLATFORM_FEE_WALLET`).

An administrator takes a listing off the site with `POST /api/model-listings/:id/block`.

Code: rules `api/_lib/model-listings.js`, endpoint `api/model-listings.js`, preview `api/_lib/model-preview.js`, private storage `api/_lib/private-store.js`, pages `pages/models*.html` with `src/models-*.js`.
