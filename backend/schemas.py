import base64
import binascii

from pydantic import BaseModel, field_validator


class ChatRequest(BaseModel):
    images: list[str]
    text: list[str]

    @field_validator("images")
    @classmethod
    def images_must_be_base64(cls, images: list[str]) -> list[str]:
        for index, image in enumerate(images):
            try:
                base64.b64decode(image, validate=True)
            except binascii.Error as exc:
                raise ValueError(f"images[{index}] is not valid base64") from exc
        return images
