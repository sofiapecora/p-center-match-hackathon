from fastapi import FastAPI

from backend.routes import router

app = FastAPI(title="Sports Data Chatbot API")
app.include_router(router)
