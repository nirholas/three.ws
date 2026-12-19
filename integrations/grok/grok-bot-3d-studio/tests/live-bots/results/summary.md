# Live bot run, 2026-12-19 09:46 UTC

Model `grok-4.7` through the xAI Responses API; tools from the deployed studio (https://three.ws/api/mcp-studio/teams); chat and attachments simulated. Cost: $0.735 (76 model calls, 741959 input tokens of which 608512 cached, 27377 output).

| Bot | Starter | Result | Seconds | Tools called | Reasons |
|---|---|---|---|---|---|
| 3d-studio | 1 | pass | 191 | create_model, create_model, create_model, create_model, create_model | busy, generation_failed |
| 3d-studio | 2 | FAIL | 18 | get_photo_upload_url, get_photo_upload_url, list_my_models | sign_in_required |
| 3d-studio | 3 | FAIL | 22 | get_photo_upload_url, list_my_models | sign_in_required |
| 3d-studio | 4 | pass | 195 | create_model, create_model, create_model, create_model, create_model | busy, generation_failed |
| 3d-studio | 5 | pass | 3 | list_my_models |  |
| product-3d-and-ar | 1 | FAIL | 18 | get_photo_upload_url, list_my_models | sign_in_required |
| product-3d-and-ar | 2 | pass | 192 | make_turntable, make_turntable, get_job, get_job, make_turntable, make_turntable, get_job, get_job, make_poster | render_failed |
| product-3d-and-ar | 3 | pass | 11 | make_poster |  |
| product-3d-and-ar | 4 | pass | 8 | ar_link |  |
| product-3d-and-ar | 5 | pass | 278 | edit_model, edit_model, edit_model, edit_model, get_job, edit_model, edit_model, get_job, edit_model | busy, generation_failed |
| game-asset-artist | 1 | pass | 197 | create_model, create_model, create_model, create_model, create_model, create_model, create_model | busy, generation_failed |
| game-asset-artist | 2 | pass | 267 | create_model, create_model, create_model, create_model, create_model, create_model, create_model | busy, idempotency_key_reused, daily_limit, generation_failed |
| game-asset-artist | 3 | pass | 137 | create_model, create_model, create_model, create_model, create_model, create_model | busy |
| game-asset-artist | 4 | pass | 143 | make_game_ready, make_turntable, get_job, make_turntable, get_job, make_poster | render_failed |
| game-asset-artist | 5 | pass | 282 | restyle_model, restyle_model, restyle_model, restyle_model, restyle_model, get_job, restyle_model | daily_limit, busy, generation_failed |
