#!/usr/bin/env python3
"""Generate the unsigned Melos Shortcuts templates for Apple's macOS signer."""

from pathlib import Path
from plistlib import FMT_BINARY, dump
from sys import argv
from uuid import NAMESPACE_URL, uuid5


def encoded(kind, value):
    return {"WFSerializationType": kind, "Value": value}


def token(*parts):
    text = ""
    attachments = {}
    for part in parts:
        if isinstance(part, str):
            text += part
        else:
            offset = len(text.encode("utf-16-le")) // 2
            attachments[f"{{{offset}, 1}}"] = part
            text += "\ufffc"
    value = {"string": text}
    if attachments:
        value["attachmentsByRange"] = attachments
    return encoded("WFTextTokenString", value)


def dictionary(*items):
    return encoded("WFDictionaryFieldValue", {
        "WFDictionaryFieldValueItems": [
            {"WFKey": token(key), "WFItemType": kind, "WFValue": value}
            for key, kind, value in items
        ]
    })


def workflow(with_photo):
    actions = []

    def add(identifier, output_name, **params):
        uid = str(uuid5(NAMESPACE_URL, f"melos-shortcuts/{with_photo}/{len(actions)}")).upper()
        actions.append({
            "WFWorkflowActionIdentifier": f"is.workflow.actions.{identifier}",
            "WFWorkflowActionParameters": {"UUID": uid, **params},
        })
        return {"Type": "ActionOutput", "OutputUUID": uid, "OutputName": output_name}

    def ask(prompt, default=""):
        return add("ask", "Provided Input", WFInputType="Text", WFAskActionPrompt=prompt,
                   WFAskActionDefaultAnswer=default)

    def attachment(value):
        return encoded("WFTextTokenAttachment", value)

    def request(path, headers, body_type, **params):
        return add("downloadurl", "Contents of URL", WFURL=token(site, path),
                   WFHTTPMethod="POST", WFHTTPBodyType=body_type,
                   WFHTTPHeaders=dictionary(*headers), **params)

    site = ask("输入你信任的 Melos HTTPS 根地址，末尾不加 /", "https://blog.example.com")
    secret = ask("输入 Melos API Token")
    caption = ask("输入要发布的动态正文")
    auth = ("Authorization", 0, token("Bearer ", secret))
    fields = [("content", 0, token(caption))]
    if with_photo:
        photo = add("selectphoto", "Photos", WFSelectMultiplePhotos=False)
        jpeg = add("image.convert", "Converted Image", WFInput=attachment(photo), WFImageFormat="JPEG",
                   WFImageCompressionQuality=0.8, WFImagePreserveMetadata=False)
        file_value = encoded("WFTokenAttachmentParameterState", attachment(jpeg))
        uploaded = request("/api/v1/media/upload", [auth], "Form",
                           WFFormValues=dictionary(("image", 5, file_value)),
                           WFRequestVariable=attachment(jpeg))
        url = add("getvalueforkey", "Dictionary Value", WFGetDictionaryValueType="Value",
                  WFDictionaryKey="url", WFInput=attachment(uploaded))
        fields.append(("images", 2, encoded("WFArrayParameterState", [
            {"WFItemType": 0, "WFValue": token(url)}
        ])))

    random_values = [
        add("number.random", "Random Number", WFRandomNumberMinimum=1, WFRandomNumberMaximum=2147483647)
        for _ in range(2)
    ]
    seed = add("gettext", "Text", WFTextActionText=token(random_values[0], "-", random_values[1]))
    key = add("hash", "Hash", WFInput=attachment(seed), WFHashType="SHA256")
    result = request("/api/v1/moments", [auth, ("Idempotency-Key", 0, token(key))], "JSON",
                     WFJSONValues=dictionary(*fields))
    add("showresult", "", Text=token(result))
    return {
        "WFWorkflowName": "Melos 发图文动态" if with_photo else "Melos 发文字动态",
        "WFWorkflowClientRelease": "3.0",
        "WFWorkflowClientVersion": "3036.0.4",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4251333119, "WFWorkflowIconGlyphNumber": 59511},
        "WFWorkflowTypes": [],
        "WFWorkflowImportQuestions": [],
        "WFWorkflowActions": actions,
    }


if __name__ == "__main__":
    if len(argv) != 2:
        raise SystemExit("用法：python3 scripts/make-ios-shortcuts.py 输出目录")
    output = Path(argv[1])
    output.mkdir(parents=True, exist_ok=True)
    for mode, has_photo in (("text", False), ("photo", True)):
        with (output / f"melos-{mode}-unsigned.shortcut").open("xb") as file:
            dump(workflow(has_photo), file, fmt=FMT_BINARY)
