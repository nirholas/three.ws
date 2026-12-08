"""Setup, shutdown and removal of the relay connection."""

from __future__ import annotations

from unittest.mock import AsyncMock, MagicMock, patch

from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.three_ws.const import (
    CONF_INSTALL_TOKEN,
    CONF_LABEL,
    CONF_PLATFORM_URL,
    CONF_REFRESH_TOKEN_ID,
    CONF_RELAY_ID,
    CONF_RELAY_URL,
    CONF_USER_ID,
    DOMAIN,
)

ENTRY_DATA = {
    CONF_RELAY_ID: "relay-123",
    CONF_RELAY_URL: "wss://relay.example.test",
    CONF_INSTALL_TOKEN: "install-token",
    CONF_LABEL: "Test home",
    CONF_PLATFORM_URL: "https://three.ws",
}


def _fake_client() -> MagicMock:
    client = MagicMock()
    client.stop = AsyncMock()
    client.connected = False
    client.open_sessions = 0
    client.denied_count = 0
    client.last_error = None
    return client


async def _setup(hass: HomeAssistant) -> tuple[MockConfigEntry, MagicMock]:
    # The test core has no HTTP server; both dependencies are core components
    # whose own setup is not under test here.
    hass.config.components.update({"http", "auth"})
    entry = MockConfigEntry(domain=DOMAIN, unique_id="relay-123", data=dict(ENTRY_DATA))
    entry.add_to_hass(hass)
    client = _fake_client()
    with patch("custom_components.three_ws.RelayClient", return_value=client):
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    return entry, client


async def test_setup_starts_the_relay_and_mints_a_local_system_user(hass: HomeAssistant) -> None:
    entry, client = await _setup(hass)
    client.start.assert_called_once()
    user = await hass.auth.async_get_user(entry.data[CONF_USER_ID])
    assert user is not None and user.system_generated
    assert hass.auth.async_get_refresh_token(entry.data[CONF_REFRESH_TOKEN_ID]) is not None


async def test_home_assistant_shutdown_awaits_the_relay_stop(hass: HomeAssistant) -> None:
    # Regression: the stop listener wrapped the async stop() in a plain lambda,
    # so Home Assistant ran it as an executor job and the coroutine it returned
    # was never awaited. Sessions stayed open and the relay socket was never
    # closed cleanly on shutdown.
    _entry, client = await _setup(hass)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    client.stop.assert_awaited_once()


async def test_unload_stops_the_relay(hass: HomeAssistant) -> None:
    entry, client = await _setup(hass)
    assert await hass.config_entries.async_unload(entry.entry_id)
    client.stop.assert_awaited_once()


async def test_removal_deletes_the_local_credential(hass: HomeAssistant) -> None:
    entry, _client = await _setup(hass)
    user_id = entry.data[CONF_USER_ID]
    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert await hass.auth.async_get_user(user_id) is None


async def test_unload_after_shutdown_logs_no_listener_error(hass: HomeAssistant, caplog) -> None:
    # Regression: a one-shot stop listener removed itself when it fired, so
    # the unload that follows shutdown logged "Unable to remove unknown job
    # listener" as an error.
    entry, client = await _setup(hass)
    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert "Unable to remove unknown job listener" not in caplog.text
    assert client.stop.await_count == 2
