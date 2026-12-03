import os
from typing import Any
from qdrant_client import QdrantClient
from qdrant_client.models import Distance, PointStruct, VectorParams


class InfinityVectorStore:
    def __init__(self, collection_name: str = "infinity_memory", vector_size: int = 768):
        self.collection_name = collection_name
        self.vector_size = vector_size
        self.url = os.getenv("QDRANT_URL", "")
        self.api_key = os.getenv("QDRANT_API_KEY", "") or None
        self.client = QdrantClient(url=self.url, api_key=self.api_key) if self.url else None

    def ensure_collection(self) -> None:
        if not self.client:
            return
        existing = [c.name for c in self.client.get_collections().collections]
        if self.collection_name not in existing:
            self.client.create_collection(
                collection_name=self.collection_name,
                vectors_config=VectorParams(size=self.vector_size, distance=Distance.COSINE),
            )

    def upsert(self, point_id: str, vector: list[float], payload: dict[str, Any]) -> None:
        if not self.client:
            raise RuntimeError("QDRANT_URL is not configured.")
        self.ensure_collection()
        self.client.upsert(
            collection_name=self.collection_name,
            points=[PointStruct(id=point_id, vector=vector, payload=payload)],
        )
