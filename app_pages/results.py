"""Results page: an overview of all matches, then one tab per match."""

import streamlit as st

from ui import blocks
from utils.matching import EXAMPLE_DESCRIPTION, Match, MatchResult, Question, mock_match
from utils.plans import render_plan

OVERVIEW = "Overview"

RESULT_CONTENTS = (
    "The sports that suit the space best, alone or combined",
    "A concept plan for each, with an area schedule",
    "Why each one fits, checked against your request",
    "Questions that would sharpen the match",
)


def open_match(name: str) -> None:
    st.session_state.view = name


def load_example() -> None:
    st.session_state.result = mock_match(EXAMPLE_DESCRIPTION, ["bergs_plan_1981.jpg"])
    st.session_state.answers = {}
    st.session_state.skipped = set()
    st.session_state.view = OVERVIEW


def save_answer(qid: str, input_key: str) -> None:
    text = st.session_state[input_key].strip()
    if not text:
        st.toast("Write an answer first, or skip the question.", icon=":material/edit:")
        return
    st.session_state.answers[qid] = text
    st.session_state.skipped.discard(qid)
    st.session_state[input_key] = ""
    st.toast("Answer saved to the request.", icon=":material/check:")


def skip_question(qid: str) -> None:
    st.session_state.skipped.add(qid)


def reopen_question(qid: str, input_key: str) -> None:
    st.session_state[input_key] = st.session_state.answers.pop(qid, "")


def unskip_all() -> None:
    st.session_state.skipped = set()


def plan(result: MatchResult, match: Match, number: int, *, detailed: bool) -> None:
    what = "Concept plan with area schedule" if detailed else "Small concept plan"
    st.image(
        render_plan(result.site, match, number=number, detailed=detailed),
        width="stretch",
        alt=f"{what} for {match.name.lower()}",
    )


def question_form(qid: str, label: str, question: Question, *, overview: bool) -> None:
    """One question with its answer field, or the saved answer."""
    input_key = f"input_{qid}"
    st.html(blocks.question_text(label, question))
    answer = st.session_state.answers.get(qid)
    if answer is not None:
        with st.container(horizontal=True, vertical_alignment="center"):
            st.html(blocks.answer(answer))
            st.button(
                "Change",
                key=f"change_{qid}",
                type="tertiary",
                on_click=reopen_question,
                args=(qid, input_key),
            )
        return
    with st.form(f"form_{qid}", border=False):
        if overview:
            st.text_area(
                "Your answer",
                key=input_key,
                height=110,
                placeholder="Your answer",
                label_visibility="collapsed",
            )
            with st.container(horizontal=True, horizontal_alignment="right"):
                st.form_submit_button(
                    "Skip for now",
                    key=f"skip_{qid}",
                    type="tertiary",
                    on_click=skip_question,
                    args=(qid,),
                )
                st.form_submit_button(
                    "Answer",
                    key=f"answer_{qid}",
                    type="primary",
                    on_click=save_answer,
                    args=(qid, input_key),
                )
        else:
            with st.container(horizontal=True, vertical_alignment="bottom"):
                st.text_input(
                    "Your answer",
                    key=input_key,
                    placeholder="Your answer",
                    label_visibility="collapsed",
                )
                st.form_submit_button(
                    "Answer", key=f"answer_{qid}", on_click=save_answer, args=(qid, input_key)
                )


def render_match(result: MatchResult, number: int, match: Match) -> None:
    """One match sheet: number and title, key figures, the plan, reasoning, questions."""
    st.html(blocks.detail_head(match))
    st.space("small")
    st.html(blocks.match_figures(result.site, match))
    with st.container(key=f"plan_frame_{match.slug}"):
        plan(result, match, number, detailed=True)

    st.space("small")
    reasoning_col, checks_col = st.columns([7, 5], gap="large")
    reasoning_col.html(blocks.section("Why it fits here", blocks.reasoning(match.reasoning)))
    checks_col.html(blocks.section("Against your request", blocks.checks(match.checks)))

    st.html(
        blocks.section("Open questions on this option")
        + blocks.note("Answer what you can. Anything left open stays on the request.")
    )
    for i, question in enumerate(match.questions, start=1):
        with st.container(key=f"qrow_{match.slug}_{question.id}"):
            question_form(f"{match.slug}:{question.id}", f"Q{i}", question, overview=False)


result: MatchResult | None = st.session_state.result

if result is None:
    # Same frame as the request page: title across, lead and actions on the
    # left, what this page will hold on the right.
    with st.container(gap=24):
        st.html(blocks.page_title("No matches yet"))
        main, aside = st.columns([7, 4], gap="large")
    with main:
        st.html(blocks.lead("Describe a building or site first; the matches show up here."))
        st.space("small")
        with st.container(horizontal=True, vertical_alignment="center"):
            if st.button(
                "Describe a space",
                key="describe",
                type="primary",
                icon=":material/arrow_forward:",
                icon_position="right",
            ):
                st.switch_page("app_pages/request.py")
            st.button("Open the example", key="open_example", type="tertiary", on_click=load_example)
    aside.html(blocks.section("What you get", blocks.ruled_list(RESULT_CONTENTS)))
    st.stop()

site = result.site

with st.container(horizontal=True, vertical_alignment="bottom"):
    st.html(blocks.site_title(site))
    if st.button("New request", key="new_request", icon=":material/add:"):
        st.switch_page("app_pages/request.py")
st.html(blocks.request_facts(site, result.request_id, result.created, len(result.matches)))

with st.expander("What we read from your request", key="read_back"):
    st.html(blocks.facts_table(result.facts))
    if result.description.strip():
        st.html(blocks.quote(result.description, "Your description"))
    if result.attachments:
        st.html(blocks.note("Attached: " + ", ".join(result.attachments)))

tabs = st.tabs([OVERVIEW, *(m.name for m in result.matches)], key="view", on_change="rerun")

with tabs[0]:
    if tabs[0].open:
        st.space("small")
        sheets = st.columns(len(result.matches), gap="medium")
        for number, (column, match) in enumerate(zip(sheets, result.matches), start=1):
            with column.container(key=f"sheet_{number}", height="stretch"):
                st.html(blocks.sheet_card_head(match))
                plan(result, match, number, detailed=False)
                st.html(blocks.card_figures(match))
                st.html(blocks.dash_list(match.reasons))
                st.space("stretch")
                st.button(
                    "Plan and details",
                    key=f"open_{match.slug}",
                    type="tertiary",
                    icon=":material/arrow_forward:",
                    icon_position="right",
                    on_click=open_match,
                    args=(match.name,),
                )

        answers = st.session_state.answers
        skipped = st.session_state.skipped
        answered = [q for q in result.questions if q.id in answers]
        pending = [q for q in result.questions if q.id not in answers and q.id not in skipped]
        numbers = {q.id: f"Q{i}" for i, q in enumerate(result.questions, start=1)}
        with st.container(key="questions"):
            intro, body = st.columns([4, 8], gap="large")
            intro.html(blocks.questions_intro(len(answered), len(result.questions)))
            with body:
                if pending:
                    question_form(pending[0].id, numbers[pending[0].id], pending[0], overview=True)
                else:
                    st.html(blocks.note("No open questions right now."))
                    if skipped:
                        st.button(
                            f"Back to skipped questions ({len(skipped)})",
                            key="unskip",
                            type="tertiary",
                            on_click=unskip_all,
                        )
                for question in answered:
                    with st.container(key=f"qrow_{question.id}"):
                        question_form(question.id, numbers[question.id], question, overview=True)

for number, (tab, match) in enumerate(zip(tabs[1:], result.matches), start=1):
    with tab:
        if tab.open:
            render_match(result, number, match)

st.html(
    blocks.footer(
        "Prototype. The matching service isn't connected yet, so every request returns "
        "this example. Layouts and figures are illustrative and haven't been checked "
        "against the sports federations' requirements."
    )
)
