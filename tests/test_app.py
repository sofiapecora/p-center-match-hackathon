from streamlit.testing.v1 import AppTest


def test_app_runs() -> None:
    at = AppTest.from_file("../streamlit_app.py").run()

    assert not at.exception
    assert at.title[0].value == "P-Center Match"
