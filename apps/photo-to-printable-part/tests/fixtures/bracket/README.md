# Bracket fixture

Hand-written answers that walk every branch of the pipeline, for
`tests/test_pipeline.py`. They are not Grok output.

| Step | What happens |
| --- | --- |
| `read` | the spec |
| `write` | a body with a bug (`Box` given two sizes), so the build fails |
| `fix-1-1` | the fixed body, with the upright too short (20 mm) and no rib |
| `review-1` | one high mismatch with a parameter fix, so round 2 changes `upright_h` without a model call |
| `review-2` | a missing rib, which needs new code, so Grok revises the body |
| `revise-2` | the body with the rib |
| `review-3` | only a low mismatch, so the loop stops and keeps round 3 |

`photo-1.jpg` is rendered from `truth.py` by `tests/make_bracket_photo.py`.
