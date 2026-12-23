"""Images made by an operation, ready for the interchange (``packedImages``)."""


def pack(images, name):
    """Embed the images as PNG, the only bytes the interchange carries."""
    for kind, image in sorted(images.items()):
        image.name = f"{name}-{kind}"
        image.file_format = "PNG"
        image.pack()
