from typing import Literal

InputModality = Literal["text", "image", "pdf", "audio", "video", "code"]
OutputModality = Literal["text", "structured_json", "audio", "embedding"]
CostTier = Literal["low", "medium", "high"]


def extract_required_modalities(has_image: bool = False, has_pdf: bool = False, has_audio: bool = False, has_video: bool = False, has_code: bool = False) -> list[InputModality]:
    modalities: list[InputModality] = ["text"]
    if has_image:
        modalities.append("image")
    if has_pdf:
        modalities.append("pdf")
    if has_audio:
        modalities.append("audio")
    if has_video:
        modalities.append("video")
    if has_code:
        modalities.append("code")
    return modalities
