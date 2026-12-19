# Live bot run, 2026-12-19 11:23 UTC

Model `grok-4.7` through the xAI Responses API; tools from the deployed studio (https://three.ws/api/mcp-studio/teams); chat and attachments simulated. Cost: $0.158 (16 model calls, 149395 input tokens of which 112768 cached, 4712 output).

| Bot | Starter | Result | Seconds | Tools called | Reasons |
|---|---|---|---|---|---|
| 3d-studio | 2 | pass | 25 | get_photo_upload_url, get_photo_upload_url, put_attachment, put_attachment, create_model | daily_limit |
| 3d-studio | 3 | pass | 21 | get_photo_upload_url, put_attachment, create_model | daily_limit |
| product-3d-and-ar | 1 | pass | 23 | get_photo_upload_url, put_attachment, create_model | daily_limit |
| product-3d-and-ar | 2 | pass | 551 | make_turntable, make_turntable, get_job, get_job |  |
