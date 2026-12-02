"""Regression tests for HTML page routes.

The API-focused suite never renders a Jinja template, so framework upgrades
that break template rendering (e.g. the Starlette 1.x ``TemplateResponse``
signature change) slip through every other test. These tests render every
page route so that class of regression is caught here.
"""

import pytest

PAGE_ROUTES = [
    "/login",
    "/",
    "/settings",
    "/maintenance",
    "/reader/1",
]


@pytest.mark.asyncio
@pytest.mark.parametrize("path", PAGE_ROUTES)
async def test_page_route_renders_html(client, path):
    """Every page route must render its template with 200 and HTML."""
    response = await client.get(path)
    assert response.status_code == 200, response.text[:500]
    assert "text/html" in response.headers["content-type"]
    assert len(response.content) > 500  # a real page, not an error stub
