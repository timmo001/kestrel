"""The Kestrel actions: moving a camera that pans or tilts, and getting a small stream ready."""

from homeassistant.components.camera import DOMAIN as CAMERA_DOMAIN
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv, service
import probatio

from .const import DOMAIN

ATTR_PAN = "pan"
ATTR_TILT = "tilt"
ATTR_SECONDS = "seconds"
ATTR_DURATION = "duration"
ATTR_WAIT = "wait"

DIRECTION = probatio.All(probatio.Coerce(float), probatio.Range(min=-1, max=1))


@callback
def async_setup_services(hass: HomeAssistant) -> None:
    """Register the actions."""
    service.async_register_platform_entity_service(
        hass,
        DOMAIN,
        "ptz_move",
        entity_domain=CAMERA_DOMAIN,
        schema={
            probatio.Optional(ATTR_PAN, default=0): DIRECTION,
            probatio.Optional(ATTR_TILT, default=0): DIRECTION,
            probatio.Optional(ATTR_SECONDS, default=1): probatio.All(
                probatio.Coerce(float), probatio.Range(min=0.1, max=60)
            ),
        },
        func="async_ptz_move",
    )
    service.async_register_platform_entity_service(
        hass,
        DOMAIN,
        "prepare_stream",
        entity_domain=CAMERA_DOMAIN,
        schema={
            probatio.Optional(ATTR_DURATION, default=60): probatio.All(
                probatio.Coerce(float), probatio.Range(min=10, max=300)
            ),
            probatio.Optional(ATTR_WAIT, default=False): cv.boolean,
        },
        func="async_prepare_stream",
    )
