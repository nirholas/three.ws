import base64

import pytest

from request_policy import (
    DEFAULT_MAX_PEOPLE,
    MAX_PEOPLE,
    RequestRejected,
    validate_request,
)

PHOTO = "https://example.com/me.jpg"
PNG_1PX = base64.b64encode(b"\x89PNG\r\n\x1a\nnot-a-real-png-but-bytes").decode()


def test_minimal_url_request_gets_defaults():
    r = validate_request({"image_url": PHOTO})
    assert r["image_url"] == PHOTO and r["image_bytes"] is None
    assert r["box"] is None and r["person_index"] is None
    assert r["max_people"] == DEFAULT_MAX_PEOPLE
    assert r["include_mesh"] is True and r["include_keypoints_3d"] is False


def test_upload_is_decoded_and_data_urls_are_accepted():
    assert validate_request({"image_base64": PNG_1PX})["image_bytes"].startswith(b"\x89PNG")
    assert validate_request({"image_base64": "data:image/png;base64," + PNG_1PX})["image_bytes"].startswith(b"\x89PNG")


@pytest.mark.parametrize(
    "payload,needle",
    [
        ({}, "exactly one of image_url"),
        ({"image_url": PHOTO, "image_base64": PNG_1PX}, "exactly one of image_url"),
        ({"image_url": "   "}, "non-empty https URL"),
        ({"image_url": "https://x/" + "a" * 5000}, "longer than"),
        ({"image_base64": "%%%"}, "not valid base64"),
        ({"image_base64": ""}, "non-empty base64"),
        ({"image_url": PHOTO, "box": [0.1, 0.1, 0.6, 0.9], "person_index": 0}, "not both"),
        ({"image_url": PHOTO, "box": [0.5, 0.5, 0.4, 0.4]}, "0 <= x0 < x1"),
        ({"image_url": PHOTO, "box": [0.1, 0.1, 0.12, 0.9]}, "too small"),
        ({"image_url": PHOTO, "box": [0.1, 0.1, "a", 0.9]}, "numbers"),
        ({"image_url": PHOTO, "box": [0.1, 0.1, float("nan"), 0.9]}, "finite"),
        ({"image_url": PHOTO, "box": [0.1, 0.1]}, "x0, y0, x1, y1"),
        ({"image_url": PHOTO, "person_index": -1}, "person_index"),
        ({"image_url": PHOTO, "person_index": True}, "person_index"),
        ({"image_url": PHOTO, "max_people": 0}, "max_people"),
        ({"image_url": PHOTO, "max_people": MAX_PEOPLE + 1}, "max_people"),
        ({"image_url": PHOTO, "include_mesh": "yes"}, "true or false"),
    ],
)
def test_rejections_carry_a_caller_sentence(payload, needle):
    with pytest.raises(RequestRejected, match=needle):
        validate_request(payload)


def test_non_object_body_is_rejected():
    with pytest.raises(RequestRejected, match="JSON object"):
        validate_request(["image_url"])


def test_box_and_person_index_pass_through():
    assert validate_request({"image_url": PHOTO, "box": [0.1, 0.05, 0.6, 0.95]})["box"] == (0.1, 0.05, 0.6, 0.95)
    assert validate_request({"image_url": PHOTO, "person_index": 2})["person_index"] == 2
