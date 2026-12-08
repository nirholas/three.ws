"""Pairing with a one-time code."""

from __future__ import annotations

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant_custom_component.test_util.aiohttp import AiohttpClientMocker

from custom_components.three_ws.const import CONF_INSTALL_TOKEN, CONF_RELAY_ID, CONF_RELAY_URL, DOMAIN

REDEEM_URL = "https://three.ws/api/home/pair/redeem"


async def _submit(hass: HomeAssistant, code: str = "abcd-1234") -> dict:
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})
    assert result["type"] is FlowResultType.FORM
    return await hass.config_entries.flow.async_configure(result["flow_id"], {"pairing_code": code})


async def test_a_valid_code_creates_the_entry(hass: HomeAssistant, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.post(
        REDEEM_URL,
        json={"relayId": "relay-1", "relayUrl": "wss://relay.test", "installToken": "tok", "label": "Flat"},
    )
    result = await _submit(hass)
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Flat"
    assert result["data"][CONF_RELAY_ID] == "relay-1"
    assert result["data"][CONF_RELAY_URL] == "wss://relay.test"
    assert result["data"][CONF_INSTALL_TOKEN] == "tok"
    # The code is normalised before it leaves the house.
    assert aioclient_mock.mock_calls[0][2]["code"] == "ABCD1234"


async def test_status_codes_map_to_their_messages(hass: HomeAssistant, aioclient_mock: AiohttpClientMocker) -> None:
    for status, error in ((404, "invalid_code"), (409, "code_used"), (410, "code_expired"), (426, "upgrade_required"), (500, "unknown")):
        aioclient_mock.clear_requests()
        aioclient_mock.post(REDEEM_URL, status=status)
        result = await _submit(hass)
        assert result["type"] is FlowResultType.FORM, status
        assert result["errors"] == {"base": error}, status


async def test_a_non_json_answer_shows_an_error_instead_of_crashing(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker
) -> None:
    # Regression: a 200 that is not JSON (a captive portal, a proxy error page)
    # raised out of response.json() and crashed the flow with an unhandled
    # exception instead of telling the user what happened.
    aioclient_mock.post(REDEEM_URL, text="<html>Sign in to the hotel Wi-Fi</html>", headers={"Content-Type": "text/html"})
    result = await _submit(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"base": "unknown"}


async def test_an_unreachable_platform_reports_cannot_connect(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker
) -> None:
    aioclient_mock.post(REDEEM_URL, exc=TimeoutError())
    result = await _submit(hass)
    assert result["errors"] == {"base": "cannot_connect"}


async def test_json_that_is_not_an_object_shows_an_error(hass: HomeAssistant, aioclient_mock: AiohttpClientMocker) -> None:
    aioclient_mock.post(REDEEM_URL, json=["relay-1"])
    result = await _submit(hass)
    assert result["errors"] == {"base": "unknown"}


async def test_a_response_missing_the_relay_fields_shows_an_error(
    hass: HomeAssistant, aioclient_mock: AiohttpClientMocker
) -> None:
    aioclient_mock.post(REDEEM_URL, json={"relayId": "relay-1"})
    result = await _submit(hass)
    assert result["errors"] == {"base": "unknown"}
